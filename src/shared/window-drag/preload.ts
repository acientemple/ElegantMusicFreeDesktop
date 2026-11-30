import { contextBridge, ipcRenderer } from "electron";

function dragWindow(position: ICommon.IPoint) {
    ipcRenderer.send("set-window-draggable", position);
}

/** 按增量移动窗口（拖动标题栏时用） */
function moveWindow(delta: ICommon.IPoint) {
    ipcRenderer.send("move-window", delta);
}

const mod = {
    dragWindow,
    moveWindow,
};

contextBridge.exposeInMainWorld("@shared/window-drag", mod);
