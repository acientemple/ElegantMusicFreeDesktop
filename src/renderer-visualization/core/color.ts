/**
 * 把透明度夹到合法区间。
 *
 * **为什么必须夹**：canvas 的 `fillStyle` 一旦拿到非法颜色字符串
 * （比如 `rgba(0,0,0,NaN)`），浏览器会**静默忽略这次赋值**，
 * 保留上一次的颜色不变 —— 画面于是变成一整片同色，
 * 而且不报任何错，极难定位。
 *
 * 效果里的透明度大多是从频谱算出来的，一个除零或越界就能产出 NaN。
 * 与其指望每个效果自己都记得判 NaN，不如在这层统一兜住：
 * 非有限值当作 0（透明），越界值夹到 [0, 1]。
 */
function safeAlpha(alpha: number): number {
    if (typeof alpha !== "number" || !Number.isFinite(alpha)) {
        return 0;
    }
    if (alpha < 0) {
        return 0;
    }
    if (alpha > 1) {
        return 1;
    }
    return alpha;
}

/**
 * 给 CSS 颜色加透明度。
 *
 * 效果需要由主题主色派生出「顶部亮、底部淡」的渐变，
 * canvas 的 fillStyle 不支持 color-mix()，只能自己转 rgba。
 * 解析不了的颜色（比如 rgb(1 2 3) 这种新语法）原样返回，
 * 由调用方配合 globalAlpha 处理。
 */
export function withAlpha(color: string, alpha: number): string {
    const trimmed = (color ?? "").trim();
    const safe = safeAlpha(alpha);

    if (trimmed.startsWith("#")) {
        let hex = trimmed.slice(1);
        if (hex.length === 3) {
            hex = hex
                .split("")
                .map((c) => c + c)
                .join("");
        }
        if (hex.length === 6) {
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            if (
                !Number.isNaN(r) &&
                !Number.isNaN(g) &&
                !Number.isNaN(b)
            ) {
                return `rgba(${r}, ${g}, ${b}, ${safe})`;
            }
        }
        return trimmed;
    }

    if (trimmed.startsWith("rgb(") && !trimmed.startsWith("rgba(")) {
        return trimmed.replace("rgb(", "rgba(").replace(")", `, ${safe})`);
    }

    return trimmed;
}

/**
 * 给 HSL 颜色加透明度。
 *
 * `shiftHue` 的输出是 `hsl(...)`，而 `withAlpha` 只认 `#rgb` 与 `rgb()`，
 * 碰上 `hsl()` 只会原样返回（等于没加透明度，渐变就不淡了）。
 * 这里把 `hsl()` 转成 `hsla()`，其余格式回落到 `withAlpha`。
 */
export function withHueAlpha(color: string, alpha: number): string {
    const trimmed = (color ?? "").trim();
    const safe = safeAlpha(alpha);
    if (trimmed.startsWith("hsl(") && !trimmed.startsWith("hsla(")) {
        return trimmed.replace("hsl(", "hsla(").replace(")", `, ${safe})`);
    }
    return withAlpha(color, safe);
}

/** #rgb / #rrggbb → [r, g, b]；解析不了返回 null */
function hexToRgb(color: string): [number, number, number] | null {
    const trimmed = (color ?? "").trim();
    if (!trimmed.startsWith("#")) {
        return null;
    }
    let hex = trimmed.slice(1);
    if (hex.length === 3) {
        hex = hex
            .split("")
            .map((c) => c + c)
            .join("");
    }
    if (hex.length !== 6) {
        return null;
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
        return null;
    }
    return [r, g, b];
}

/**
 * 把主题色解析成 RGB 三元组。
 *
 * 需要**逐像素**着色时用得上 —— 比如频谱瀑布要把亮度写进 ImageData，
 * 光靠 `withAlpha` 生成的 CSS 颜色字符串是做不到的。
 *
 * 只认 `#rgb` / `#rrggbb`；`hsl()` / `rgb()` 之类解析不了时返回 null，
 * 由调用方决定回退方案。
 */
export function parseThemeColor(color: string): [number, number, number] | null {
    return hexToRgb(color);
}

/**
 * 把颜色转成色相偏移后的版本。
 *
 * 粒子、烟花这类效果需要「同一个主色的不同变体」，
 * 直接用主色会显得单调；转成 HSL 偏移色相后既有层次又不会跑偏主题色。
 * 解析不了的颜色原样返回。
 */
export function shiftHue(color: string, degrees: number): string {
    const rgb = hexToRgb(color);
    if (!rgb) {
        return color;
    }
    const [r, g, b] = rgb.map((v) => v / 255);

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;

    let hue = 0;
    let saturation = 0;
    if (delta !== 0) {
        saturation = delta / (1 - Math.abs(2 * lightness - 1));
        if (max === r) {
            hue = 60 * (((g - b) / delta) % 6);
        } else if (max === g) {
            hue = 60 * ((b - r) / delta + 2);
        } else {
            hue = 60 * ((r - g) / delta + 4);
        }
    }
    if (hue < 0) {
        hue += 360;
    }

    const shifted = (hue + degrees + 360) % 360;
    return `hsl(${shifted.toFixed(1)}, ${(saturation * 100).toFixed(
        1,
    )}%, ${(lightness * 100).toFixed(1)}%)`;
}
