import { setupI18n } from "@/shared/i18n/renderer";
import AppConfig from "@shared/app-config/renderer";
import messageBus from "@shared/message-bus/renderer/extension";
import { applyWindowTitle } from "@renderer/core/window-title";

export default async function () {
    // TODO: broadcast
    await AppConfig.setup();
    await setupI18n();
    applyWindowTitle("main");
    messageBus.subscribeAppState(["playerState", "musicItem", "repeatMode", "parsedLrc", "lyricText"]);
    messageBus.sendCommand("SyncAppState");
}
