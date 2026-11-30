const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const hash = '5bab14e2381f2e8033306f8eb43faec4';

async function probe(label, url) {
    const t0 = Date.now();
    try {
        const res = await fetch(url, {
            headers: { 'user-agent': UA, referer: 'https://www.kugou.com/' },
            signal: AbortSignal.timeout(12000),
        });
        const text = await res.text();
        let status = '?';
        let playUrl = '';
        try {
            const j = JSON.parse(text);
            status = j?.status ?? j?.errcode ?? '?';
            playUrl = String(j?.url || j?.data?.play_url || '').slice(0, 55);
        } catch {
            status = 'not-json:' + text.slice(0, 50);
        }
        console.log(
            `[${label}] ${Date.now() - t0}ms http=${res.status} status=${status} url=${playUrl}`,
        );
    } catch (e) {
        console.log(`[${label}] ERR ${e.message}`);
    }
}

(async () => {
    await probe(
        'A m.kugou playInfo',
        `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${hash}`,
    );
    await probe(
        'B www.kugou play/getdata',
        `https://www.kugou.com/yy/index.php?r=play/getdata&hash=${hash}&album_id=`,
    );
    await probe(
        'C mobileservice song/url',
        `https://mobileservice.kugou.com/api/v5/song/url?hash=${hash}`,
    );
    await probe(
        'D mobileservice song/info',
        `https://mobileservice.kugou.com/api/v3/song/info?hash=${hash}`,
    );
    await probe(
        'E kugou service play',
        `https://service.kugou.com/yy/index.php?r=play/getdata&hash=${hash}&album_id=`,
    );
    await probe(
        'F kugou mobile service play',
        `https://mobileservice.kugou.com/api/v3/song/url?hash=${hash}&album_id=`,
    );
})();
