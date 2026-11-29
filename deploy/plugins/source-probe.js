/**
 * 音源通道探测 —— 一次性诊断插件
 *
 * 目的：一次性测清「网页版服务端（Render，新加坡出口）」到各个音源接口的可用性，
 * 为「完整版搜索」的多源改造提供实测依据。
 *
 * 用法：调用 getLyric 方法，把要探测的分段名放在 musicItem.id 里：
 *   {"platform":"通道探测","id":"part1"} → { rawLrc: "<JSON 报告>" }
 *
 * 分段：
 *   ip      —— 服务器出口 IP 与所属地区
 *   netease —— 网易云官方接口（搜索 / 详情 / 歌词 / 取链）
 *   gd      —— GD音乐台（境内聚合：搜索 / 取链 / 歌词）
 *   qq      —— QQ 音乐全链路（搜索 / vkeys 取链 / 官方取链 / 歌词）
 *   kugou   —— 酷狗全链路（搜索 / 取流 / 歌曲信息）
 *   meting  —— Meting（境内聚合取链）
 *   alt     —— 其它候选的境内聚合接口（并行探测）
 *
 * 这是一次性诊断插件，量完就删。
 */

const axios = require('axios');

const PLATFORM = '通道探测';

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const TIMEOUT = 7000;

const NETEASE_HEADERS = {
    'user-agent': USER_AGENT,
    referer: 'https://music.163.com/',
    origin: 'https://music.163.com',
    cookie: 'os=pc; appver=2.9.7',
    accept: 'application/json, text/plain, */*',
};

const QQ_HEADERS = { 'user-agent': USER_AGENT, referer: 'https://y.qq.com/' };
const KG_HEADERS = { 'user-agent': USER_AGENT, referer: 'https://www.kugou.com/' };
const PLAIN_HEADERS = { 'user-agent': USER_AGENT };

/** 响应体太长会撑爆报告，只留开头 */
function excerpt(value, max = 240) {
    let text = '';
    if (typeof value === 'string') {
        text = value;
    } else {
        try {
            text = JSON.stringify(value);
        } catch (e) {
            text = String(value);
        }
    }
    if (!text) {
        return '';
    }
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 跑一个探测，失败也记下来，不让整个报告挂掉 */
async function runProbe(name, fn) {
    const startedAt = Date.now();
    try {
        const detail = (await fn()) || {};
        return { ...detail, name, ok: true, ms: Date.now() - startedAt };
    } catch (e) {
        return {
            name,
            ok: false,
            ms: Date.now() - startedAt,
            status: e?.response?.status ?? null,
            error: String(e?.message || e).slice(0, 200),
            body: e?.response?.data ? excerpt(e.response.data) : '',
        };
    }
}

/* ------------------------------ 分段探测 ------------------------------ */

async function partIp() {
    return [
        await runProbe('ipify', async () => {
            const res = await axios.get('https://api.ipify.org', {
                params: { format: 'json' },
                timeout: TIMEOUT,
            });
            return { data: excerpt(res.data) };
        }),
        await runProbe('ip-api', async () => {
            const res = await axios.get('http://ip-api.com/json', {
                params: { fields: 'query,country,countryCode,as,isp' },
                timeout: TIMEOUT,
            });
            return { data: excerpt(res.data) };
        }),
    ];
}

async function partNetease() {
    return [
        await runProbe('netease.search/get', async () => {
            const res = await axios.get('https://music.163.com/api/search/get', {
                params: { s: '黄昏', type: 1, offset: 0, limit: 5 },
                headers: NETEASE_HEADERS,
                timeout: TIMEOUT,
            });
            return {
                code: res.data?.code,
                count: res.data?.result?.songs?.length ?? null,
                data: excerpt(res.data),
            };
        }),
        await runProbe('netease.song/detail', async () => {
            const res = await axios.get('https://music.163.com/api/song/detail', {
                params: { ids: '[190072]' },
                headers: NETEASE_HEADERS,
                timeout: TIMEOUT,
            });
            const song = res.data?.songs?.[0];
            return {
                code: res.data?.code,
                duration: song?.duration ?? null,
                picUrl: song?.album?.picUrl ?? null,
            };
        }),
        await runProbe('netease.song/lyric', async () => {
            const res = await axios.get('https://music.163.com/api/song/lyric', {
                params: { id: '190072', lv: 1, kv: 1, tv: -1 },
                headers: NETEASE_HEADERS,
                timeout: TIMEOUT,
            });
            const lrc = typeof res.data?.lrc?.lyric === 'string' ? res.data.lrc.lyric : '';
            return { code: res.data?.code, len: lrc.length, head: lrc.slice(0, 100) };
        }),
        await runProbe('netease.player/url', async () => {
            const res = await axios.get(
                'https://music.163.com/api/song/enhance/player/url',
                {
                    params: { ids: '[190072]', br: 128000 },
                    headers: NETEASE_HEADERS,
                    timeout: TIMEOUT,
                },
            );
            const item = res.data?.data?.[0];
            return {
                code: res.data?.code,
                url: item?.url ?? null,
                br: item?.br ?? null,
                size: item?.size ?? null,
                time: item?.time ?? null,
            };
        }),
    ];
}

async function partGd() {
    return [
        await runProbe('gd.search.netease', async () => {
            const res = await axios.get('https://music-api.gdstudio.xyz/api.php', {
                params: {
                    types: 'search',
                    source: 'netease',
                    name: '黄昏',
                    count: 5,
                },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
            });
            const list = Array.isArray(res.data) ? res.data : [];
            return {
                count: list.length,
                first: list[0]
                    ? excerpt({
                          id: list[0].id,
                          name: list[0].name,
                          artist: list[0].artist,
                          album: list[0].album,
                      })
                    : '',
                data: excerpt(res.data),
            };
        }),
        await runProbe('gd.url.netease', async () => {
            const res = await axios.get('https://music-api.gdstudio.xyz/api.php', {
                params: {
                    types: 'url',
                    source: 'netease',
                    id: '190072',
                    br: 128000,
                },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
            });
            return { data: excerpt(res.data) };
        }),
        await runProbe('gd.lyric.netease', async () => {
            const res = await axios.get('https://music-api.gdstudio.xyz/api.php', {
                params: { types: 'lyric', source: 'netease', id: '190072' },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
            });
            const lrc = typeof res.data?.lyric === 'string' ? res.data.lyric : '';
            return { len: lrc.length, head: lrc.slice(0, 100) };
        }),
    ];
}

async function partQq() {
    const out = [];
    let mid = '';
    out.push(
        await runProbe('qq.search', async () => {
            const res = await axios.get(
                'https://c.y.qq.com/soso/fcgi-bin/client_search_cp',
                {
                    params: { p: 1, n: 5, w: '黄昏', format: 'json' },
                    headers: QQ_HEADERS,
                    timeout: TIMEOUT,
                },
            );
            const list = res.data?.data?.song?.list || [];
            mid = list[0]?.songmid || '';
            return {
                count: list.length,
                mid,
                first: list[0]
                    ? excerpt({
                          songname: list[0].songname,
                          interval: list[0].interval,
                          singer: list[0].singer?.[0]?.name,
                          albumname: list[0].albumname,
                      })
                    : '',
            };
        }),
    );
    if (!mid) {
        out.push({ name: 'qq.skip', ok: false, error: '没搜到 songmid，后续探测跳过' });
        return out;
    }
    out.push(
        await runProbe('qq.vkeys.link', async () => {
            const res = await axios.get('https://api.vkeys.cn/music/tencent/song/link', {
                params: { mid, quality: 6 },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
            });
            return {
                code: res.data?.code,
                url: res.data?.data?.url ?? null,
                kbps: res.data?.data?.kbps ?? null,
                data: excerpt(res.data),
            };
        }),
    );
    out.push(
        await runProbe('qq.vkeys.info', async () => {
            const res = await axios.get('https://api.vkeys.cn/music/tencent/song/info', {
                params: { mid },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
            });
            return { code: res.data?.code, data: excerpt(res.data) };
        }),
    );
    out.push(
        await runProbe('qq.play_single_song', async () => {
            const res = await axios.get(
                'https://c.y.qq.com/base/fcgi-bin/fcg_play_single_song.fcg',
                {
                    params: { format: 'json', songmid: mid, guid: '1234567890' },
                    headers: QQ_HEADERS,
                    timeout: TIMEOUT,
                },
            );
            const item = res.data?.data?.[0];
            return {
                code: res.data?.code,
                seconds: item?.seconds ?? null,
                url: item?.url?.[0] ?? null,
            };
        }),
    );
    out.push(
        await runProbe('qq.lyric', async () => {
            const res = await axios.get(
                'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg',
                {
                    params: { songmid: mid, format: 'json', nobase64: 1, g_tk: 5381 },
                    headers: QQ_HEADERS,
                    timeout: TIMEOUT,
                },
            );
            const lrc = typeof res.data?.lyric === 'string' ? res.data.lyric : '';
            return { code: res.data?.code, len: lrc.length, head: lrc.slice(0, 100) };
        }),
    );
    out.push(
        await runProbe('qq.s01s.lyric', async () => {
            const res = await axios.get(
                'https://tang.api.s01s.cn/music_open_api.php',
                { params: { mid }, headers: PLAIN_HEADERS, timeout: TIMEOUT },
            );
            const lrc =
                typeof res.data?.song_lyric === 'string' ? res.data.song_lyric : '';
            return { len: lrc.length, head: lrc.slice(0, 100), data: excerpt(res.data) };
        }),
    );
    return out;
}

async function partKugou() {
    const out = [];
    let hash = '';
    out.push(
        await runProbe('kg.search', async () => {
            const res = await axios.get('https://songsearch.kugou.com/song_search_v2', {
                params: {
                    keyword: '黄昏',
                    page: 1,
                    pagesize: 5,
                    platform: 'WebFilter',
                    userid: 0,
                    clientver: 2000,
                    iscorrection: 1,
                    privilege_filter: 0,
                    area_code: 1,
                    filter: 10,
                },
                headers: KG_HEADERS,
                timeout: TIMEOUT,
            });
            const list = res.data?.data?.lists || [];
            hash = list[0]?.FileHash || '';
            return {
                count: list.length,
                hash,
                first: list[0]
                    ? excerpt({
                          name: list[0].SongName,
                          singer: list[0].SingerName,
                          duration: list[0].Duration,
                          album: list[0].AlbumName,
                          albumId: list[0].AlbumID,
                      })
                    : '',
            };
        }),
    );
    if (!hash) {
        out.push({ name: 'kg.skip', ok: false, error: '没搜到 hash，后续探测跳过' });
        return out;
    }
    out.push(
        await runProbe('kg.playInfo', async () => {
            const res = await axios.get('https://m.kugou.com/app/i/getSongInfo.php', {
                params: { cmd: 'playInfo', hash },
                headers: KG_HEADERS,
                timeout: TIMEOUT,
            });
            return {
                status: res.data?.status,
                url: res.data?.url ?? null,
                fileSize: res.data?.fileSize ?? null,
                time: res.data?.time ?? null,
                bitRate: res.data?.bitRate ?? null,
            };
        }),
    );
    out.push(
        await runProbe('kg.song/info', async () => {
            const res = await axios.get(
                'https://mobileservice.kugou.com/api/v3/song/info',
                { params: { hash }, headers: KG_HEADERS, timeout: TIMEOUT },
            );
            return {
                status: res.data?.status,
                duration: res.data?.data?.duration ?? null,
                data: excerpt(res.data),
            };
        }),
    );
    return out;
}

async function partMeting() {
    return [
        await runProbe('meting.url.netease', async () => {
            const res = await axios.get('https://api.injahow.cn/meting/', {
                params: { server: 'netease', type: 'url', id: '190072' },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
                maxRedirects: 0,
                validateStatus: () => true,
            });
            const location = res.headers?.location || '';
            let size = 0;
            if (location) {
                const head = await axios.head(
                    location.replace(/^http:/, 'https:'),
                    {
                        headers: PLAIN_HEADERS,
                        timeout: TIMEOUT,
                        validateStatus: () => true,
                    },
                );
                size = Number(head.headers?.['content-length'] || 0);
            }
            return {
                status: res.status,
                location: excerpt(location),
                size,
            };
        }),
        await runProbe('meting.search.netease', async () => {
            const res = await axios.get('https://api.injahow.cn/meting/', {
                params: { server: 'netease', type: 'search', id: '黄昏' },
                headers: PLAIN_HEADERS,
                timeout: TIMEOUT,
            });
            return { data: excerpt(res.data) };
        }),
    ];
}

/** 其它候选的境内聚合接口 —— 互不影响，并行探测 */
const ALT_ENDPOINTS = [
    {
        name: 'vkeys.netease.search',
        url: 'https://api.vkeys.cn/music/netease/search',
        params: { keywords: '黄昏' },
    },
    {
        name: 's01s.netease.search',
        url: 'https://tang.api.s01s.cn/music_open_api.php',
        params: { source: 'netease', type: 'search', name: '黄昏' },
    },
    {
        name: 'peektrue.netease.url',
        url: 'https://api.pearktrue.cn/api/music/',
        params: { source: 'netease', type: 'url', id: '190072' },
    },
    {
        name: 'heimuer.netease.url',
        url: 'https://www.heimuer.xyz/api/music/',
        params: { source: 'netease', type: 'url', id: '190072' },
    },
    {
        name: 'btstu.soso.url',
        url: 'https://api.btstu.cn/soso/',
        params: { type: 'url', id: '190072' },
    },
    {
        name: 'songsk.netease.url',
        url: 'https://api.songsk.com/netease/',
        params: { source: 'netease', type: 'url', id: '190072' },
    },
    {
        name: 'lolimi.meting.url',
        url: 'https://api.lolimi.cn/meting/',
        params: { server: 'netease', type: 'url', id: '190072' },
    },
    {
        name: 'oioweb.search',
        url: 'https://api.oioweb.cn/search',
        params: { keywords: '黄昏' },
    },
];

async function partAlt() {
    return Promise.all(
        ALT_ENDPOINTS.map((endpoint) =>
            runProbe(endpoint.name, async () => {
                const res = await axios.get(endpoint.url, {
                    params: endpoint.params,
                    headers: PLAIN_HEADERS,
                    timeout: TIMEOUT,
                    validateStatus: () => true,
                });
                return {
                    status: res.status,
                    data: excerpt(res.data),
                };
            }),
        ),
    );
}

const PARTS = {
    ip: partIp,
    netease: partNetease,
    gd: partGd,
    qq: partQq,
    kugou: partKugou,
    meting: partMeting,
    alt: partAlt,
};

/* ------------------------------ 插件入口 ------------------------------ */

module.exports = {
    platform: PLATFORM,
    version: '1.0.0',
    author: 'MusicFree',
    description: '临时诊断插件：探测网页版服务端出口到各音源接口的可用性',
    cacheControl: 'no-cache',

    async getLyric(musicItem) {
        const part = String(musicItem?.id || '').trim() || 'netease';
        const runner = PARTS[part];
        const report = {
            part,
            at: new Date().toISOString(),
            results: [],
        };
        if (!runner) {
            report.error = `未知分段：${part}；可用分段：${Object.keys(PARTS).join(', ')}`;
            return { rawLrc: JSON.stringify(report), translation: '' };
        }
        try {
            report.results = await runner();
        } catch (e) {
            report.error = String(e?.message || e).slice(0, 300);
        }
        return { rawLrc: JSON.stringify(report), translation: '' };
    },
};
