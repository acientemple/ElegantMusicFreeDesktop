import { localPluginName } from "@/common/constant";
import { i18n } from "@shared/i18n/renderer";

/**
 * 默认歌单（我喜欢的歌）。
 *
 * `title` 是个 **getter**：模块是在 i18n 初始化**之前**被求值的
 * （静态 import 早于 `setupI18n()`），那一刻 `i18n.t()` 只会返回 undefined。
 * 写成普通属性的话，这个标题就永远是空的。
 * 用 getter 则是在**真正读取的时候**才翻译 —— 读到时 i18n 早就绪了。
 */
export default {
    id: "favorite",
    get title() {
        return i18n.t("media.default_favorite_sheet_name");
    },
    platform: localPluginName,
    musicList: [],
    $$sortIndex: -1,
    $sortIndex: -1,
};
