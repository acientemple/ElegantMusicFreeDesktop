const BASE = 'https://musicfree-web.onrender.com';

async function api(path, body) {
    const res = await fetch(BASE + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(180000),
    });
    return res.json();
}

async function pluginList() {
    const plugins = await api('/api/plugins');
    return plugins.result || plugins;
}

(async () => {
    // 1. 等新版本上线（插件内容变了，hash 就会变）
    const before = await pluginList();
    const mcBefore = before.find((p) => p.platform === '音乐排行榜');
    console.log('部署前 hash:', mcBefore.hash.slice(0, 12));
    for (let i = 0; i < 40; i++) {
        const list = await pluginList().catch(() => null);
        const mc = list?.find((p) => p.platform === '音乐排行榜');
        if (mc && mc.hash !== mcBefore.hash) {
            console.log(`新版本已上线 hash: ${mc.hash.slice(0, 12)}`);
            break;
        }
        console.log(`#${i} 等待部署…`);
        await new Promise((r) => setTimeout(r, 15000));
    }

    // 2. 线上实测：新加坡 IP 下网易云会被挡，应由酷狗兜底
    const list = await pluginList();
    const mc = list.find((p) => p.platform === '音乐排行榜');
    const ft = list.find((p) => p.platform === '完整版搜索');
    console.log('\n网易音乐 v' + mc.version + ' / 完整版搜索 v' + ft.version);

    const call = (plugin, method, args) =>
        api('/api/plugin/call', {
            hash: plugin.hash,
            platform: plugin.platform,
            method,
            args,
        }).then((r) => {
            if (r.error) throw new Error(JSON.stringify(r.error));
            return r.result;
        });

    for (const [label, plugin] of [
        ['网易音乐', mc],
        ['完整版搜索', ft],
    ]) {
        for (const type of ['sheet', 'album', 'artist']) {
            const res = await call(plugin, 'search', ['周杰伦', 1, type]);
            const data = res.data || [];
            const kg = data.filter((x) => String(x.id).startsWith('kg:')).length;
            const qq = data.filter((x) => String(x.id).startsWith('qq:')).length;
            console.log(
                `[${label}][${type}] ${data.length} 条 | 网易云 ${data.length - kg - qq} / 酷狗 ${kg} / QQ ${qq}`,
            );
            data.slice(0, 2).forEach((x) =>
                console.log('     ', x.id, '|', x.title || x.name, '|', x.artist),
            );
        }
    }

    // 3. 酷狗兜底歌单：详情 + 取链 + 取词
    const sheet = await call(mc, 'search', ['周杰伦', 1, 'sheet']);
    const kgSheet = (sheet.data || []).find((x) => String(x.id).startsWith('kg:'));
    if (!kgSheet) {
        console.log('\n没有拿到酷狗兜底歌单（网易云这次没被挡？）');
        return;
    }
    console.log('\n酷狗兜底歌单:', kgSheet.title);
    const detail = await call(mc, 'getMusicSheetInfo', [kgSheet, 1]);
    console.log('曲目数:', detail.musicList.length);
    let ok = 0;
    let fail = 0;
    for (const t of detail.musicList.slice(0, 6)) {
        try {
            const src = await call(mc, 'getMediaSource', [t, 'standard']);
            ok++;
            console.log(
                '   取链 OK',
                /y\.qq\.com/.test(src.headers?.referer || '') ? 'QQ兜底' : '酷狗',
                '|',
                t.title,
                '|',
                String(src.url).slice(0, 58),
            );
        } catch (e) {
            fail++;
            console.log('   取链失败', t.title, String(e.message).slice(0, 80));
        }
    }
    console.log('取链：成功', ok, '失败', fail);
    const lyr = await call(mc, 'getLyric', [detail.musicList[0]]);
    console.log('歌词:', JSON.stringify(lyr).slice(0, 120));
})();
