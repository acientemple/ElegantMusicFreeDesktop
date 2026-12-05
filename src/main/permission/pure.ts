/**
 * 权限请求策略（纯逻辑，零依赖）。
 *
 * 背景：
 *   上游 MusicFree 在 `src/main/index.ts` 里用
 *   `session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(true))`
 *   把**所有权限、所有来源**一律放行，注释称「与 Electron 默认行为一致」。
 *
 *   但默认行为并不是「全部放行」——Chromium 对每个权限类型都有各自的
 *   默认策略（多数是拒绝，通知/剪贴板等在部分平台是询问）。
 *   一律放行意味着：
 *     - 麦克风、摄像头、定位、通知、剪贴板读取、串口、USB、HID、
 *       屏幕捕获、IDLE 检测……全部无条件开放；
 *     - 渲染进程加载了第三方内容（插件的 MV 页面、远程封面、歌词页），
 *       且窗口开着 `nodeIntegration`，这些页面有机会触达各类系统能力；
 *     - 任何一个第三方插件被投毒，都能静默开麦、定位、读剪贴板。
 *
 * 关于插件的威胁模型（2026-12-05 核实，勿再沿用旧说法）：
 *   插件代码由 `shared/plugin-manager/main/plugin.ts` 用 `Function()`
 *   在**主进程**里执行，不在渲染进程。它拿不到渲染进程的
 *   `navigator.mediaDevices`，所以「插件直接开麦」这条路径不成立。
 *   但主进程拥有完整 Node 权限，插件投毒的危害远不止麦克风，
 *   权限白名单只是纵深防御的一层，不能当作对插件的隔离边界。
 *
 * 策略：
 *   - **默认拒绝**。白名单里的才放行，其余一律拒绝。
 *   - 麦克风（audio）放行：声音识别歌词与卡拉OK是核心功能。
 *   - 摄像头（video）拒绝：应用没有任何用到摄像头的场景。
 *   - 其它权限类型全部拒绝：本应用不需要定位、通知、串口、USB、
 *     HID、屏幕捕获、IDLE 检测、传感器、蓝牙等。
 *
 * 这个模块只做判定，不碰 Electron，方便单测。
 */

/** 权限请求的判定结果 */
export type PermissionDecision = "allow" | "deny";

/** 麦克风/摄像头的媒体类型 */
export type MediaType = "audio" | "video" | "unknown";

/** 判定所需的输入 */
export interface IPermissionContext {
    /** 权限类型，如 "media"、"geolocation"、"notifications" */
    permission: string;
    /** 发起请求的 origin，如 "file://" 或 "https://example.com" */
    requestingOrigin?: string;
    /** 媒体权限的具体类型；其它权限类型为 undefined */
    mediaType?: MediaType;
    /** 是否是主框架发起（子框架请求额外收紧） */
    isMainFrame?: boolean;
}

/**
 * 允许的媒体类型。
 *
 * 只放行音频输入 —— 音频识别歌词与卡拉OK需要它。
 * 摄像头没有任何使用场景，一律拒绝。
 */
const ALLOWED_MEDIA_TYPES: MediaType[] = ["audio"];

/**
 * 本应用需要、且已实现的功能所必需的权限类型。
 *
 * 目前只有媒体设备访问一项。往这里加类型时，
 * 请同时确认「有没有对应的用户可见功能」——
 * 白名单里的权限都会被插件间接拿到。
 */
const ALLOWED_PERMISSIONS: string[] = ["media"];

/**
 * 判定一次权限请求。
 *
 * 规则：
 * 1. 权限类型必须在白名单里；
 * 2. 媒体权限还要求媒体类型是 audio；
 * 3. 只放行主框架发起的请求 —— 本应用的界面都在主框架里，
 *    子框架请求只可能来自第三方内容。
 */
export function decidePermission(
    context: IPermissionContext,
): PermissionDecision {
    const { permission, mediaType, isMainFrame } = context;

    if (!ALLOWED_PERMISSIONS.includes(permission)) {
        return "deny";
    }

    // 主框架判定收紧：只放行 isMainFrame === true。
    //
    // 这里不能写成 `isMainFrame === false` 才拒绝 —— 那样在
    // isMainFrame 为 undefined（details 缺失）时会意外放行，
    // 而「拿不到来源信息」恰恰是最需要拒绝的情况。
    // 主框架判定是必填字段，undefined 意味着信息缺失，按拒绝处理。
    if (isMainFrame !== true) {
        return "deny";
    }

    if (permission === "media") {
        if (!mediaType || !ALLOWED_MEDIA_TYPES.includes(mediaType)) {
            return "deny";
        }
    }

    return "allow";
}

/**
 * 把请求处理器传来的媒体类型数组收敛成一个结论。
 *
 * 只要数组里混进了 video，整体就不能放行 —— 因为
 * `getUserMedia({audio: true, video: true})` 会同时要两种，
 * 按数组整体判定才不会漏掉摄像头。
 *
 * 注意 `getUserMedia({audio: true})` 在 Chromium 里传过来的数组
 * 是 `['audio']`，但 `{video: true}` 传的是 `['video']`；
 * 混着要时才是 `['audio', 'video']`。
 */
export function collapseMediaTypes(
    mediaTypes?: Array<"video" | "audio">,
): MediaType | undefined {
    if (!mediaTypes || mediaTypes.length === 0) {
        return undefined;
    }
    if (mediaTypes.includes("video")) {
        return "video";
    }
    if (mediaTypes.includes("audio")) {
        return "audio";
    }
    return "unknown";
}

/**
 * 判断一个 origin 是否是本应用自身的页面。
 *
 * 应用的所有窗口都加载 webpack 打包出来的本地入口：
 * - 打包后是 `file://` 协议；
 * - 开发态是 `http://localhost:<port>`。
 *
 * 插件内容不在其中 —— 插件以 `Function()` 在主进程里跑，
 * 没有独立的 origin，其请求会带上主框架的 origin。
 */
export function isAppOrigin(origin?: string): boolean {
    const raw = (origin ?? "").trim();
    if (!raw) {
        return false;
    }
    if (raw === "file://" || raw.startsWith("file://")) {
        return true;
    }
    // 开发态的本地开发服务器
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(raw);
}

/**
 * 人类可读的拒绝原因，写进日志便于排查。
 */
export function describeDenial(context: IPermissionContext): string {
    const { permission, mediaType, requestingOrigin } = context;
    const origin = requestingOrigin ?? "未知来源";
    if (permission === "media") {
        return `拒绝媒体权限（类型=${mediaType ?? "unknown"}）来源 ${origin}`;
    }
    return `拒绝权限 ${permission} 来源 ${origin}`;
}
