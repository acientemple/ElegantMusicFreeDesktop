import { forwardRef } from "react";
import SvgAsset, { SvgAssetIconNames } from "@/renderer/components/SvgAsset";
import { useLongPress } from "@/hooks/useLongPress";
import { isWeb } from "@/renderer/utils/is-web";
import "./index.scss";

interface IProps {
    selected?: boolean;
    onClick?: () => void;
    onDoubleClick?: () => void;
    onContextMenu?: (...args: any) => void;
    iconName?: SvgAssetIconNames;
    title?: string;
}

/**
 * ref 转发出去了：侧边栏「我的歌单」在定位当前歌曲时需要拿到目标项
 * 的 DOM 来做 scrollIntoView。
 */
const ListItem = forwardRef<HTMLDivElement, IProps>(function ListItem(
    props,
    ref,
) {
    const {
        selected,
        onClick,
        onDoubleClick,
        iconName,
        title,
        onContextMenu,
    } = props ?? {};

    /**
     * 触屏上没有右键，长按出菜单。
     *
     * 侧边栏这一项的右键菜单是「重命名 / 删除」之类的歌单操作，
     * 手机上用长按也能用。
     */
    const longPress = useLongPress((e) => {
        onContextMenu?.(e);
    });

    return (
        <div
            ref={ref}
            onClick={() => {
                // 长按刚弹过菜单，这一下 click 不算点击
                if (longPress.firedRef.current) {
                    longPress.firedRef.current = false;
                    return;
                }
                onClick?.();
            }}
            onDoubleClick={onDoubleClick}
            onContextMenu={(e) => {
                // 网页版要拦掉浏览器自带的右键菜单
                if (isWeb()) {
                    e.preventDefault();
                }
                onContextMenu?.(e);
            }}
            onPointerDown={longPress.onPointerDown}
            onPointerMove={longPress.onPointerMove}
            onPointerUp={longPress.onPointerUp}
            onPointerCancel={longPress.onPointerCancel}
            title={title}
            role="button"
            className="side-bar--list-item-container"
            data-selected={selected}
        >
            {iconName ? <SvgAsset iconName={iconName}></SvgAsset> : null}
            <span>{title ?? ""}</span>
        </div>
    );
});

export default ListItem;
