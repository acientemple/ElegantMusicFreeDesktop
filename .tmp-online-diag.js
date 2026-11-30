const BASE = 'http://127.0.0.1:8788';

async function api(path, body) {
    const res = await fetch(BASE + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(120000),
    });
    return res.json();
}

(async () => {
    await new Promise((r) => setTimeout(r, 4000));
    const health = await api('/api/health');
    console.log('health:', JSON.stringify(health));

    const raw = await api('/api/plugins');
    const list = Array.isArray(raw) ? raw : raw?.result || [];
    const mc = list.find((p) => p.platform === '音乐排行榜');
    console.log('插件 hash', mc.hash.slice(0, 10), 'v' + mc.version);

    const call = (method, args) =>
        api('/api/plugin/call', {
            hash: mc.hash,
            platform: mc.platform,
            method,
            args,
        });

    const free = {
        id: 'kg:5bab14e2381f2e8033306f8eb43faec4',
        title: '稻香 (童声版)',
        artist: '贝瓦儿歌',
    };
    const s1 = await call('getMediaSource', [free, 'standard']);
    console.log('免费曲取链:', JSON.stringify(s1).slice(0, 220));

    const vip = {
        id: 'kg:B3A52A7A958BF0AED0EBFBA2E9A818B7',
        title: '晴天',
        artist: '周杰伦',
    };
    const s2 = await call('getMediaSource', [vip, 'standard']);
    console.log('付费曲取链:', JSON.stringify(s2).slice(0, 220));

    const lyr = await call('getLyric', [vip]);
    console.log('歌词:', JSON.stringify(lyr).slice(0, 140));
})();
