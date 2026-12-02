/**
 * 离线审计台 —— 判定「随音乐」还是「按自己节奏」。
 *
 * ── 为什么不用截图差分 ──
 *
 * 截图差分只看「像素变了多少」。但
 *   (a) 随音乐改变形状（球面被频谱捏出凹凸）
 *   (b) 随音乐改变亮度分布（柱状条长短不一）
 * 两者的像素差可以一样大；更要命的是，
 * 「按自己节奏」的效果只要在动，像素就一定变，
 * 于是它和「随音乐」的效果在截图差分里长得一样。
 * 实机截图审计里 spectrumSphere 的 Δ音乐=0.03、Δ基线=0.03，
 * 两个数几乎相同 —— 不是它没动，是这个量具看不见它怎么动。
 *
 * ── 这里的做法 ──
 *
 * 直接调效果的 render()，给它一块**记录用的假画布**：
 * 每次画线、填色、画弧都记成一条「绘制指令」。
 * 于是「画面」变成了一串可比较的数值。
 *
 * 再把时间**完全控制住**：效果普遍用 `performance.now()` 算 dt，
 * 而 dt 决定了「自转」了多少。我们在审计台里把 performance.now
 * 换成可控的假时钟，于是同一个效果可以被逐帧复现。
 *
 * ── 单因子对照 ──
 *
 * 关键在于把「变了什么」拆成两个独立的因子：
 *
 *   音乐因子：只改频谱（节拍、bpm、电平全部冻住），时间也冻住
 *   时钟因子：只推进时间（频谱、节拍全部冻住）
 *
 * 于是：
 *   R = 谱 A 与谱 B 在**同一时刻**的指令流差异   → 音乐响应量
 *   S = 同一谱在**相邻两刻**的指令流差异           → 自身运动量
 *
 * R / S 很大 → 画面主要被音乐推动  →「随音乐」
 * R / S 很小 → 画面主要自己在动    →「按自己节奏」
 *
 * 这个比值把「动了多少」和「为什么动」分开了，截图差分做不到。
 *
 * 另外单测节拍响应 Rb：只改 beat，其余全冻住。
 * 有些效果是「只跟鼓点跳」，把它单列出来才说得清。
 *
 * ── 复现检查 ──
 *
 * 同一组条件跑两遍，差异必须为 0。
 * 不为 0 说明效果里有随机性或隐藏状态，结论不可信 —— 先修可复现性。
 */

/* ------------------------------------------------------------------ *
 * 假画布：把每一次绘制记成一条可比较的指令
 * ------------------------------------------------------------------ */

/** 数值格式化：抹掉浮点尾巴 */
const fmt = (n) => {
    if (!Number.isFinite(n)) {
        return String(n);
    }
    const r = Math.round(n * 1000) / 1000;
    return Object.is(r, -0) ? "0" : String(r);
};

/**
 * 样式 → 可比较的字符串。
 *
 * 颜色可能是普通字符串，也可能是**渐变对象**。
 * 直接比较对象引用的话，两次运行各创建一个渐变，必然不等 ——
 * 那不是效果不可复现，是量具在比对象身份。
 * 所以给渐变对象挂一个可比较的键（停靠点序列）。
 */
function styleKey(style) {
    if (typeof style === "string") {
        return style;
    }
    if (style && typeof style === "object") {
        return style.__key ?? "__gradient";
    }
    return String(style);
}

/** 一条绘制指令。
 *
 * @param t 指令类型（arc / moveTo / fill …）
 * @param n 数值参数（坐标、半径、角度…）
 * @param s 字符串参数（颜色、文字…）
 */
const op = (t, n = [], s = "") => ({ t, n, s });

export class RecordingContext {
    /**
     * @param sink 共享的指令池。可以传数组，也可以传一个返回数组的函数 ——
     *              离屏画布需要能换池子（每组运行换一个），
     *              所以它拿到的是函数而不是数组。
     */
    constructor(sink, id) {
        this.sinkRef = sink;
        this.id = id ?? "main";
        this.owner = null;
        this.path = [];
        this.fillStyle = "#000";
        this.strokeStyle = "#000";
        this.lineWidth = 1;
        this.globalAlpha = 1;
        this.globalCompositeOperation = "source-over";
        this.lineCap = "butt";
        this.lineJoin = "miter";
        this.font = "10px sans-serif";
        this.textAlign = "start";
        this.textBaseline = "alphabetic";
        this.shadowBlur = 0;
        this.shadowColor = "rgba(0,0,0,0)";
        this.imageSmoothingEnabled = true;
        this.filter = "none";
        this._stack = [];
    }

    /** 当前该往哪个池子写 */
    get sink() {
        return typeof this.sinkRef === "function"
            ? this.sinkRef()
            : this.sinkRef;
    }

    #push(o) {
        this.sink.push(o);
        // 离屏画布：记录这一帧画了什么，作为它的「当前内容指纹」。
        // 必须是**逐帧**的，不能累积 ——
        // neonTunnel 用乒乓缓冲，上一帧的反馈源会带到下一帧，
        // 累积下来的指纹在两次运行间长度不同，比出来永远是「不一样」。
        // 那是量具在比历史长度，不是画面变了。
        if (this.owner) {
            this.owner.__frameOps = this.owner.__frameOps ?? [];
            this.owner.__frameOps.push(`${o.t}|${o.n.map(fmt).join(",")}|${o.s}`);
            this.owner.__signature = this.owner.__frameOps.join("\n");
            this.owner.__fingerprint = hashBytes(
                new TextEncoder().encode(this.owner.__signature),
            );
        }
    }

    // ── 路径 ──
    beginPath() {
        this.path = [];
        this.#push(op("beginPath"));
    }
    moveTo(x, y) {
        this.path.push(`M${fmt(x)},${fmt(y)}`);
        this.#push(op("moveTo", [x, y]));
    }
    lineTo(x, y) {
        this.path.push(`L${fmt(x)},${fmt(y)}`);
        this.#push(op("lineTo", [x, y]));
    }
    quadraticCurveTo(cx, cy, x, y) {
        this.path.push(`Q${fmt(cx)},${fmt(cy)},${fmt(x)},${fmt(y)}`);
        this.#push(op("quadraticCurveTo", [cx, cy, x, y]));
    }
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
        this.path.push(`B${fmt(c1x)},${fmt(c1y)},${fmt(c2x)},${fmt(c2y)},${fmt(x)},${fmt(y)}`);
        this.#push(op("bezierCurveTo", [c1x, c1y, c2x, c2y, x, y]));
    }
    closePath() {
        this.path.push("Z");
        this.#push(op("closePath"));
    }
    arc(x, y, r, a0, a1, ccw) {
        this.path.push(`A${fmt(x)},${fmt(y)},${fmt(r)}`);
        this.#push(op("arc", [x, y, r, a0, a1], ccw ? "1" : "0"));
    }
    arcTo(x1, y1, x2, y2, r) {
        this.path.push(`AT${fmt(x1)},${fmt(y1)},${fmt(x2)},${fmt(y2)},${fmt(r)}`);
        this.#push(op("arcTo", [x1, y1, x2, y2, r]));
    }
    rect(x, y, w, h) {
        this.path.push(`R${fmt(x)},${fmt(y)},${fmt(w)},${fmt(h)}`);
        this.#push(op("rect", [x, y, w, h]));
    }
    roundRect(x, y, w, h, r) {
        this.path.push(`RR${fmt(x)},${fmt(y)},${fmt(w)},${fmt(h)}`);
        this.#push(op("roundRect", [x, y, w, h, r]));
    }
    ellipse(x, y, rx, ry, rot, a0, a1, ccw) {
        this.path.push(`E${fmt(x)},${fmt(y)},${fmt(rx)},${fmt(ry)}`);
        this.#push(op("ellipse", [x, y, rx, ry]));
    }

    // ── 绘制 ──
    fill() {
        this.#push(
            op("fill", [], `${styleKey(this.fillStyle)}|${fmt(this.globalAlpha)}`),
        );
    }
    stroke() {
        this.#push(
            op(
                "stroke",
                [this.lineWidth],
                `${styleKey(this.strokeStyle)}|${fmt(this.globalAlpha)}`,
            ),
        );
    }
    fillRect(x, y, w, h) {
        this.#push(op("fillRect", [x, y, w, h], styleKey(this.fillStyle)));
    }
    strokeRect(x, y, w, h) {
        this.#push(op("strokeRect", [x, y, w, h], styleKey(this.strokeStyle)));
    }
    clearRect(x, y, w, h) {
        this.#push(op("clearRect", [x, y, w, h]));
    }
    fillText(text, x, y) {
        this.#push(op("fillText", [x, y], `${text}|${this.fillStyle}`));
    }
    strokeText(text, x, y) {
        this.#push(op("strokeText", [x, y], `${text}|${this.strokeStyle}`));
    }
    drawImage(img, ...args) {
        // 记录离屏画布的**像素签名**，而不是对象身份 ——
        // 两次运行各建一个 canvas，对象 id 必然不同，
        // 比 id 等于在比「是不是同一个对象」，跟画面没关系。
        this.#push(
            op(
                "drawImage",
                args.map(fmt),
                img?.__signature ?? img?.__fingerprint ?? img?.id ?? "?",
            ),
        );
    }
    putImageData(imageData) {
        // 像素类效果（spectrumFalls）的画面整个住在 ImageData 里。
        // 这里**不能**只记哈希：哈希只有「一样 / 不一样」两态，
        // 任何一点差别都算满分差异，量程直接饱和（实测四个维度全是 0.25）。
        // 降采样成一张小网格，保留「哪里亮、亮多少」，差异才有分辨力。
        const sig = imageSignature(imageData);
        // 离屏画布要记住自己的指纹，主画布 drawImage 时才取得到
        if (this.owner) {
            this.owner.__fingerprint = hashBytes(
                new TextEncoder().encode(sig.join(",")),
            );
        }
        this.#push(op("putImageData", sig));
    }
    createImageData(w, h) {
        return {
            width: w,
            height: h,
            data: new Uint8ClampedArray(Math.max(0, w * h * 4)),
        };
    }
    getImageData(x, y, w, h) {
        return {
            width: w,
            height: h,
            data: new Uint8ClampedArray(Math.max(0, w * h * 4)),
        };
    }

    // ── 渐变 ──
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
        this.#push(op("createRadialGradient", [x0, y0, r0, x1, y1, r1]));
        return this.#makeGradient();
    }
    createLinearGradient(x0, y0, x1, y1) {
        this.#push(op("createLinearGradient", [x0, y0, x1, y1]));
        return this.#makeGradient();
    }
    #makeGradient() {
        const sink = this.sink;
        const stops = [];
        return {
            /** 可比较的键：停靠点序列 */
            __key: "",
            addColorStop(offset, color) {
                stops.push(`${fmt(offset)}:${color}`);
                sink.push(op("stop", [offset], String(color)));
                this.__key = stops.join(";");
            },
        };
    }
    createPattern() {
        return {};
    }

    // ── 变换 / 状态 ──
    save() {
        this._stack.push({
            fillStyle: this.fillStyle,
            strokeStyle: this.strokeStyle,
            lineWidth: this.lineWidth,
            globalAlpha: this.globalAlpha,
            globalCompositeOperation: this.globalCompositeOperation,
            lineCap: this.lineCap,
            lineJoin: this.lineJoin,
            font: this.font,
            textAlign: this.textAlign,
            textBaseline: this.textBaseline,
            imageSmoothingEnabled: this.imageSmoothingEnabled,
        });
        this.#push(op("save"));
    }
    restore() {
        const s = this._stack.pop();
        if (s) {
            Object.assign(this, s);
        }
        this.#push(op("restore"));
    }
    translate(x, y) {
        this.#push(op("translate", [x, y]));
    }
    rotate(a) {
        this.#push(op("rotate", [a]));
    }
    scale(x, y) {
        this.#push(op("scale", [x, y]));
    }
    setTransform(a, b, c, d, e, f) {
        this.#push(op("setTransform", [a, b, c, d, e, f]));
    }
    resetTransform() {
        this.#push(op("resetTransform"));
    }
    clip() {
        this.#push(op("clip"));
    }
}

/** 字节数组的快速指纹（FNV-1a，32 位） */
function hashBytes(data) {
    if (!data || !data.length) {
        return "empty";
    }
    let h = 0x811c9dc5;
    const step = Math.max(1, Math.floor(data.length / 4096));
    for (let i = 0; i < data.length; i += step) {
        h ^= data[i] & 0xff;
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `${data.length}:${h.toString(16)}`;
}

/**
 * ImageData 的降采样亮度签名。
 *
 * 把画面压成一张 12×8 的小网格，每格记平均亮度。
 * 像素类效果（spectrumFalls）的画面内容差别全在这里，
 * 比哈希有分辨力得多。
 */
function imageSignature(imageData) {
    const width = imageData?.width ?? 0;
    const height = imageData?.height ?? 0;
    const data = imageData?.data;
    const GW = 12;
    const GH = 8;
    const sig = new Array(GW * GH).fill(0);
    if (!width || !height || !data) {
        return sig;
    }
    const counts = new Array(GW * GH).fill(0);
    for (let y = 0; y < height; y++) {
        const gy = Math.min(GH - 1, Math.floor((y / height) * GH));
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const alpha = data[i + 3] / 255;
            if (alpha <= 0) {
                continue;
            }
            const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
            const k = gy * GW + Math.min(GW - 1, Math.floor((x / width) * GW));
            sig[k] += lum * alpha;
            counts[k]++;
        }
    }
    for (let k = 0; k < sig.length; k++) {
        sig[k] = counts[k] ? Math.round(sig[k] / counts[k]) : 0;
    }
    return sig;
}

/* ------------------------------------------------------------------ *
 * 指令流的数值距离
 * ------------------------------------------------------------------ */

/**
 * 把「颜色 | 全局不透明度」拆成「稳定的颜色键」+「可比较的数值」。
 *
 * ── 为什么必须拆 ──
 *
 * 颜色里的 alpha 是**连续变化**的：哪怕每帧只动 0.0001，
 * 颜色字符串也跟着变。
 *
 * 如果把整串颜色当成桶键，那么每一帧的每一条指令都会落进**不同的桶** ——
 * 量具会把「alpha 变化了万分之零点一」判成「这条指令彻底变了」。
 * 于是所有「颜色随时间连续变化」的效果，
 * 自身运动量 S 会被这一个机制人为地抬高，耦合度被压低。
 *
 * 那不是效果的问题，是量具把「颜色变了」当成了「一样/不一样」两态 ——
 * 和当初哈希指纹把像素差压成两态是同一类毛病。
 *
 * 所以：颜色里不变的 RGB/HSL 部分当桶键，**alpha 改走数值通道**，
 * 按变化幅度计分（alpha 变化 0.1 就是 0.1，不是「完全变了」）。
 *
 * rgb() / rgba() / hsl() / hsla() 都要认 ——
 * 效果里 `shiftHue` 产出的正是 hsl()，最常见。
 */
function splitPaint(paint) {
    const raw = String(paint);
    const bar = raw.indexOf("|");
    let color = raw;
    let globalAlpha = 1;
    if (bar >= 0) {
        const rest = raw.slice(bar + 1);
        const parsedGlobal = Number(rest);
        if (Number.isFinite(parsedGlobal)) {
            color = raw.slice(0, bar);
            globalAlpha = parsedGlobal;
        }
    }

    const matched = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(color.trim());
    if (matched) {
        const parts = matched[2].split(",").map((v) => v.trim());
        if (parts.length >= 3) {
            const nums = parts.map((v) => parseFloat(v));
            if (nums.every((v) => Number.isFinite(v))) {
                const alpha = parts.length >= 4 ? nums[3] : 1;
                return {
                    key: `${matched[1]}(${parts.slice(0, 3).join(",")})`,
                    alpha: [alpha, globalAlpha],
                };
            }
        }
    }
    return { key: color, alpha: [globalAlpha] };
}

/**
 * 两串**长度不同**的坐标：排序后双指针对齐。
 *
 * 逐位比较在「中间少了一项」时会整体错位：
 * 比如一圈环被裁掉时，后面的环全部对不上号，
 * 比出来的是「错位」而不是「画面变了」。
 *
 * 排序 + 双指针允许跳过对不上的项，
 * 把差异摊回到真正变化的地方。
 */
function alignedDistance(listA, listB) {
    const a = [...listA].sort((p, q) => p[0] - q[0]);
    const b = [...listB].sort((p, q) => p[0] - q[0]);
    let i = 0;
    let j = 0;
    let sum = 0;
    let matched = 0;
    while (i < a.length && j < b.length) {
        const na = a[i];
        const nb = b[j];
        let d = 0;
        const m = Math.min(na.length, nb.length);
        for (let k = 0; k < m; k++) {
            const scale = Math.max(1, Math.abs(na[k]), Math.abs(nb[k]));
            d += Math.abs(na[k] - nb[k]) / scale;
        }
        // 差距太大就认为这一对不匹配，跳过靠前的那一个
        if (d > 1) {
            if (na[0] <= nb[0]) {
                i++;
            } else {
                j++;
            }
            continue;
        }
        sum += d;
        matched++;
        i++;
        j++;
    }
    // 没配上的部分按「一整个元素」计代价
    const unmatched = a.length - matched + (b.length - matched);
    return (sum + unmatched) / Math.max(1, Math.max(a.length, b.length));
}

/**
 * 两条指令流的差异度（0 表示完全一致）。
 *
 * 不是「字符串是否相等」那种 0/1 判据 —— 那样只要有一个坐标差了
 * 1 像素就等于「完全变了」，量程会饱和到 1，失去分辨力。
 * 这里按参数逐个比：数值差按相对量算，颜色差算一个固定权重。
 *
 * ── 为什么先分桶再比 ──
 *
 * 有些效果把绘制按类别分组（wireframe 按深度分三档画），
 * 一个元素换档就会让后面所有元素整体错位，
 * 按顺序比会报出「全都不一样」的巨大差异 ——
 * 那是分组造成的，不是画面变了。
 *
 * 粒子类效果同样：发射数一变，后面所有指令的序号都平移了。
 *
 * 所以按「指令类型 + 颜色」分桶，桶内保序比较。
 * 这样同一档里的线段仍然逐条对齐（形状信息保住了），
 * 而跨档错位不会污染结果。
 *
 * 桶内**长度不一致**时（少画了几个元素），改用排序对齐 ——
 * 见 alignedDistance。
 */
export function opDistance(a, b) {
    const mapA = new Map();
    const mapB = new Map();
    for (const o of a) {
        const paint = splitPaint(o.s);
        const k = `${o.t}|${paint.key}`;
        let list = mapA.get(k);
        if (!list) {
            list = [];
            mapA.set(k, list);
        }
        list.push([...o.n, ...paint.alpha]);
    }
    for (const o of b) {
        const paint = splitPaint(o.s);
        const k = `${o.t}|${paint.key}`;
        let list = mapB.get(k);
        if (!list) {
            list = [];
            mapB.set(k, list);
        }
        list.push([...o.n, ...paint.alpha]);
    }

    let numDiff = 0;
    let typeDiff = 0;
    for (const [k, listA] of mapA) {
        const listB = mapB.get(k);
        if (!listB) {
            // 这一桶在另一边完全不存在
            typeDiff += listA.length;
            continue;
        }
        if (listA.length === listB.length) {
            // 长度一致 → 逐位比，形状信息最完整
            const n = listA.length;
            for (let i = 0; i < n; i++) {
                const na = listA[i];
                const nb = listB[i];
                const m = Math.min(na.length, nb.length);
                for (let j = 0; j < m; j++) {
                    const scale = Math.max(
                        1,
                        Math.abs(na[j]),
                        Math.abs(nb[j]),
                    );
                    numDiff += Math.abs(na[j] - nb[j]) / scale;
                }
                numDiff += Math.abs(na.length - nb.length);
            }
        } else {
            // 长度不一致 → 排序对齐，别让整体错位污染结果
            numDiff += alignedDistance(listA, listB) *
                Math.max(listA.length, listB.length);
            typeDiff += Math.abs(listA.length - listB.length);
        }
    }
    for (const [k, listB] of mapB) {
        if (!mapA.has(k)) {
            typeDiff += listB.length;
        }
    }

    const total = Math.max(a.length, b.length, 1);
    return (numDiff + typeDiff) / total;
}

/* ------------------------------------------------------------------ *
 * 可控时钟 / 固定随机数 / DOM 桩
 * ------------------------------------------------------------------ */

/** 把 performance.now() 换成我们说了算的 */
export function installClock(startMs = 1000) {
    const real = globalThis.performance;
    const original = real.now;
    let now = startMs;
    const patched = () => now;
    try {
        Object.defineProperty(real, "now", {
            value: patched,
            configurable: true,
            writable: true,
        });
    } catch {
        real.now = patched;
    }
    return {
        advance(ms) {
            now += ms;
        },
        /** 把时钟拨回某个时刻 —— 每组运行都要重来一遍 */
        set(ms) {
            now = ms;
        },
        get value() {
            return now;
        },
        restore() {
            try {
                Object.defineProperty(real, "now", {
                    value: original,
                    configurable: true,
                    writable: true,
                });
            } catch {
                real.now = original;
            }
        },
    };
}

/**
 * 固定 Math.random —— 种子写死，每次运行完全一致。
 *
 * 六个效果（battery / fireworks / particle / ripple / starburst / tunnel）
 * 用随机数做发射。不固定种子的话它们两次运行就不一样，
 * 复现检查会失败，后面所有结论都不可信。
 */
export function installSeededRandom(seed = 20261202) {
    const original = Math.random;
    let state = seed >>> 0;
    Math.random = () => {
        // xorshift32
        state ^= state << 13;
        state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 0x100000000;
    };
    return {
        /** 把随机序列拨回起点 —— 每组运行都要重来一遍 */
        reset(s = seed) {
            state = s >>> 0;
        },
        restore() {
            Math.random = original;
        },
    };
}

/**
 * DOM 桩 —— 只提供效果真正用到的东西：document.createElement("canvas")。
 *
 * neonTunnel 用双缓冲、spectrumFalls 用像素缓冲，
 * 没有桩它们连跑都跑不起来。
 *
 * 离屏画布的指令**汇进主指令池**：spectrumFalls 的画面整个住在
 * putImageData 里，如果离屏指令不进池子，主池里只剩一条 drawImage，
 * 每帧看起来一模一样 —— 那不是效果不动，是量具看不见它。
 */
export function installDom(sharedSink) {
    const had = "document" in globalThis;
    const original = globalThis.document;
    let counter = 0;
    /** 本次会话创建过的所有离屏画布 */
    const canvases = [];
    /** 当前该往哪写：每组运行都会换一个新的指令池 */
    let currentSink = sharedSink;
    const sinkGetter = () => currentSink;
    globalThis.document = {
        createElement(tag) {
            const id = `${tag}#${counter++}`;
            const ctx = new RecordingContext(sinkGetter, id);
            const canvas = {
                id,
                width: 300,
                height: 150,
                tagName: String(tag).toUpperCase(),
                /** 离屏画布当前的像素指纹 */
                __fingerprint: "empty",
                getContext() {
                    return ctx;
                },
            };
            // 让 putImageData 能把指纹写回画布对象
            ctx.owner = canvas;
            canvases.push(canvas);
            return canvas;
        },
    };
    return {
        /** 每组运行换一个指令池 */
        setSink(sink) {
            currentSink = sink;
        },
        /** 每帧开始时清掉离屏指纹的累积 */
        beginFrame() {
            for (const canvas of canvases) {
                canvas.__frameOps = [];
                canvas.__fingerprint = "empty";
            }
        },
        restore() {
            if (had) {
                globalThis.document = original;
            } else {
                delete globalThis.document;
            }
        },
    };
}

/* ------------------------------------------------------------------ *
 * 谐波合成：造出「像真音乐」的频谱
 * ------------------------------------------------------------------ */

const F_MIN = 40;
const F_MAX = 16000;
const BINS = 256;

function binOf(hz) {
    const ratio = F_MAX / F_MIN;
    const t = Math.log(hz / F_MIN) / Math.log(ratio);
    return Math.max(0, Math.min(BINS - 1, Math.round(t * (BINS - 1))));
}

/** 谱型：低音 / 高音 / 宽频 */
const CHORDS = {
    low: [82.4, 98.0, 73.4],
    high: [440.0, 523.3, 659.3],
    wide: [82.4, 440.0, 659.3],
};

/**
 * 造一帧音频。
 *
 * @param chord 谱型名（决定频谱落在哪一段）
 * @param beat  节拍包络（0..1）
 * @param tick  第几帧 —— 让频谱与节拍随时间轻微起伏
 * @param gain  音量倍率 —— 用来单独测「电平」这一维
 */
export function makeFrame(chord, beat = 0.35, tick = 0, gain = 1) {
    // chord 传 null = 静音：频谱全零、电平为零
    const notes = chord ? (CHORDS[chord] ?? CHORDS.wide) : [];
    const frequency = new Uint8Array(BINS);
    const waveform = new Uint8Array(BINS);
    let energy = 0;

    // 音量包络：真实音乐不会每一帧都一样响
    const swell = 0.82 + 0.18 * Math.sin(tick * 0.21);

    for (const hz0 of notes) {
        for (let h = 1; h <= 12; h++) {
            const hz = hz0 * h;
            if (hz > F_MAX) {
                break;
            }
            const bin = binOf(hz);
            const amp = (240 * swell * gain) / Math.pow(h, 1.15);
            if (amp > frequency[bin]) {
                frequency[bin] = amp;
            }
            if (amp > energy) {
                energy = amp;
            }
        }
    }
    // 一点点底噪，让「安静」和「极安静」能区分开
    // （静音组不留底噪：静音就该是彻底的静）
    if (notes.length > 0) {
        for (let i = 0; i < BINS; i++) {
            const noise = 4 + 3 * Math.sin(i * 0.7 + tick * 0.11);
            if (noise > frequency[i]) {
                frequency[i] = noise;
            }
        }
    }
    for (let i = 0; i < BINS; i++) {
        const t = i / BINS;
        let v = 0;
        for (const hz0 of notes) {
            for (let h = 1; h <= 6; h++) {
                v +=
                    ((46 * swell * gain) / h) *
                    Math.sin(2 * Math.PI * hz0 * h * t + tick * 0.05);
            }
        }
        waveform[i] = Math.max(0, Math.min(255, Math.round(128 + v)));
    }

    return {
        frequency,
        waveform,
        level: Math.min(1, energy / 255),
        beat,
        bpm: 120,
        playing: true,
        available: true,
        state: "ok",
    };
}

/**
 * 节拍包络随帧变化。
 *
 * 真实音乐里节拍是脉冲式的：120BPM 下每 30 帧来一下重拍。
 * 有些效果（fireworks）只在 beat > 0.5 时才发射，
 * 节拍恒定的话它们会一帧都不画 —— 那不是效果没反应，是探针没给它鼓点。
 *
 * @param mode "live" 脉冲式；"flat" 恒定
 */
export function beatAt(mode, tick) {
    if (mode === "flat") {
        return 0.35;
    }
    const phase = (tick * 0.04) % 1;
    return Math.max(0, 1 - phase * 6) ** 2;
}

/* ------------------------------------------------------------------ *
 * 跑一个效果，记录逐帧的指令
 * ------------------------------------------------------------------ */

const THEME = {
    primary: "#3b82f6",
    secondary: "#8b5cf6",
    background: "#000000",
    text: "#ffffff",
};

/**
 * 跑一段帧序列，返回每帧的指令数组。
 *
 * @param chord  谱型
 * @param beat   固定的节拍包络
 * @param frames 帧数
 */
/** 逐帧距离的平均值 */
function meanFrameDistance(a, b) {
    const n = Math.min(a.length, b.length);
    if (n === 0) {
        return 0;
    }
    let sum = 0;
    for (let i = 0; i < n; i++) {
        sum += opDistance(a[i], b[i]);
    }
    return sum / n;
}

/* ------------------------------------------------------------------ *
 * 审计一个效果
 * ------------------------------------------------------------------ */

/**
 * 对一个效果做完整审计。
 *
 * ── 音乐被拆成三个正交维度 ──
 *
 * 用户问的是「跟音乐有没有关联」。但「音乐」至少包含三样互相独立的东西：
 *
 *   音色 R_timbre  频谱长什么样（低频重还是高频重）
 *   强弱 R_level   整体音量多大
 *   节奏 R_beat    鼓点什么时候来
 *
 * 只测一个维度会得出片面的结论。比如一个只跟鼓点跳的效果，
 * 换频谱它纹丝不动 —— 但它显然「跟音乐有关联」。
 * 所以三个维度分开测，最后再合并判断。
 *
 * ── 每一维怎么测 ──
 *
 * 全部采用**单因子对照**：只动一个变量，其余（时间、其它音乐维度）
 * 全部冻住，然后比指令流。
 *
 *   R_timbre : 低音谱 vs 高音谱（音量、节拍、时间全同）
 *   R_level  : 响 vs 轻（频谱、节拍、时间全同）
 *   R_beat   : 有鼓点 vs 无鼓点（频谱、音量、时间全同）
 *
 * ── 自身运动量 S ──
 *
 * 全冻结组：频谱恒定、节拍恒定、音量恒定，只有时间在走。
 * 这一组内部相邻帧的差异，才是纯粹的「自己按自己的节奏动」。
 *
 * ── 复现检查 E ──
 *
 * 同一条件跑两遍，差异必须为 0。不为 0 说明效果本身不确定，
 * 后面所有结论都不可信 —— 先修可复现性再说。
 */
export function auditEffect(factory, options = {}) {
    const size = options.size ?? { width: 960, height: 540 };
    const frames = options.frames ?? 60;
    const frameMs = options.frameMs ?? 1000 / 60;
    const seed = options.seed ?? 20261202;

    const clock = installClock(1000);
    const random = installSeededRandom(seed);
    // 离屏缓冲的指令汇进这里，所以必须在建池之前装 DOM 桩
    const sharedSink = [];
    const dom = installDom(sharedSink);

    /**
     * 跑一组：重置时钟与随机数，从同一初始状态出发。
     *
     * @param frozen true 表示把 tick 也冻住（音量为常数），
     *                用于测量纯粹的自身运动量。
     */
    const run = (opts) => {
        clock.set(1000);
        random.reset(seed);
        const effect = factory();
        effect.reset?.();
        const sink = [];
        // 离屏画布也要写进这一组的池子
        dom.setSink(sink);
        const ctx = new RecordingContext(sink, "main");
        effect.init?.(ctx, size);
        const perFrame = [];
        // 先预热：让积分器（电量、粒子计数）进入稳态。
        // 不预热的话，量到的是「效果刚启动时在爬坡」，不是音乐的影响。
        const warmup = opts.warmup ?? 30;
        for (let i = 0; i < frames + warmup; i++) {
            clock.advance(frameMs);
            // 离屏缓冲的指纹按帧重置
            dom.beginFrame();
            const before = sink.length;
            const tick = opts.frozen ? 0 : i;
            effect.render(
                ctx,
                size,
                makeFrame(
                    opts.chord ?? "low",
                    opts.beatMode === "flat" ? 0.35 : beatAt(opts.beatMode, i),
                    tick,
                    opts.gain ?? 1,
                ),
                THEME,
            );
            if (i >= warmup) {
                perFrame.push(sink.slice(before));
            }
        }
        return perFrame;
    };

    try {
        // 基准组：低音谱 + 脉冲节拍 + 正常音量
        const base = run({ chord: "low", beatMode: "live", gain: 1 });
        // 复现组
        const base2 = run({ chord: "low", beatMode: "live", gain: 1 });
        // 音色组：只换频谱
        const timbre = run({ chord: "high", beatMode: "live", gain: 1 });
        // 强弱组：只换音量
        const level = run({ chord: "low", beatMode: "live", gain: 0.25 });
        // 节奏组：只换节拍
        const beat = run({ chord: "low", beatMode: "flat", gain: 1 });
        // 全冻结组：只有时间在走。
        //
        // 两处讲究：
        // 1) 节拍恒为 0 —— 冲击类效果（beat 的包络会衰减）若给一个恒定的
        //    beat，那段衰减会被算成「自身运动」，而它其实是音乐的余波。
        // 2) 先跑 30 帧预热再开始测 —— 让所有积分器（电量、计数、粒子）
        //    先进入稳态，否则它们的「从零开始爬升」也被算成自身运动。
        const warmup = 30;
        const frozen = (() => {
            clock.set(1000);
            random.reset(seed);
            const effect = factory();
            effect.reset?.();
            const sink = [];
            dom.setSink(sink);
            const ctx = new RecordingContext(sink, "main");
            effect.init?.(ctx, size);
            const perFrame = [];
            for (let i = 0; i < frames + warmup; i++) {
                clock.advance(frameMs);
                dom.beginFrame();
                const before = sink.length;
                effect.render(ctx, size, makeFrame("low", 0, 0, 1), THEME);
                if (i >= warmup) {
                    perFrame.push(sink.slice(before));
                }
            }
            return perFrame;
        })();

        // ── 静音对照组 ──
        //
        // 这是「跟音乐有没有关联」最直接的检验：
        // **音乐停了，画面会不会也停？**
        //
        // 有些效果的「自转」其实是被冻结的频谱驱动的
        // （比如 fluid 的涡旋场由频谱生成，频谱恒定则涡旋恒定地转），
        // 把它算成「按自己节奏」是冤枉了它。
        //
        // 静音组把频谱、音量、节拍全部清零，
        // 于是剩下的运动才是真正与音乐无关的那部分。
        const silence = (() => {
            clock.set(1000);
            random.reset(seed);
            const effect = factory();
            effect.reset?.();
            const sink = [];
            dom.setSink(sink);
            const ctx = new RecordingContext(sink, "main");
            effect.init?.(ctx, size);
            const perFrame = [];
            for (let i = 0; i < frames + warmup; i++) {
                clock.advance(frameMs);
                dom.beginFrame();
                const before = sink.length;
                effect.render(ctx, size, makeFrame(null, 0, 0, 0), THEME);
                if (i >= warmup) {
                    perFrame.push(sink.slice(before));
                }
            }
            return perFrame;
        })();

        const R_timbre = meanFrameDistance(base, timbre);
        const R_level = meanFrameDistance(base, level);
        const R_beat = meanFrameDistance(base, beat);
        const E = meanFrameDistance(base, base2);

        let S = 0;
        for (let i = 1; i < frozen.length; i++) {
            S += opDistance(frozen[i - 1], frozen[i]);
        }
        S /= Math.max(1, frozen.length - 1);

        let S_silence = 0;
        for (let i = 1; i < silence.length; i++) {
            S_silence += opDistance(silence[i - 1], silence[i]);
        }
        S_silence /= Math.max(1, silence.length - 1);

        // 音乐总响应：三轴取最大 —— 任一维度上音乐说了算就算数
        const R_music = Math.max(R_timbre, R_level, R_beat);
        const ratio = S > 1e-6 ? R_music / S : null;
        // 耦合度：音乐停下来，运动量掉下去多少（1 = 完全跟着音乐停）
        const coupling =
            S > 1e-6 ? Math.max(0, 1 - S_silence / S) : null;
        const opsPerFrame = Math.round(
            base.reduce((s, f) => s + f.length, 0) / Math.max(1, base.length),
        );

        return {
            timbre: +R_timbre.toFixed(5),
            level: +R_level.toFixed(5),
            beat: +R_beat.toFixed(5),
            music: +R_music.toFixed(5),
            selfMotion: +S.toFixed(5),
            silenceMotion: +S_silence.toFixed(5),
            coupling: coupling === null ? null : +coupling.toFixed(3),
            reproduceError: +E.toFixed(5),
            ratio: ratio === null ? null : +ratio.toFixed(2),
            timbreRatio: S > 1e-6 ? +(R_timbre / S).toFixed(2) : null,
            opsPerFrame,
        };
    } finally {
        dom.restore();
        random.restore();
        clock.restore();
    }
}
