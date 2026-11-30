/**
 * 酷我音乐 —— 歌单检索与播放
 *
 * 搜索页的「歌单」标签页原先只有网易云 / 酷狗 / QQ 的源，酷我不在其中。
 * 酷我自己的歌单体系很全（用户歌单、精品歌单都有），补进来正好多一个选择。
 *
 * 酷我 Web 的接口分两套，混用会踩坑：
 *
 * - `/api/www/**`、`/api/v1/**` —— 老网关。每个请求都要带一个 `Secret` 头，
 *   它是用服务端下发的一个 cookie 算出来的（见下面的 `computeSecret`）。
 *   **歌单检索与歌单详情只在这套里有**。
 * - `/openapi/v1/**` —— 新网关。不用 Secret，**取链与歌词走这套**。
 *
 * Secret 的来龙去脉：
 *
 * 1. GET 一次首页，服务端下发 cookie
 *    `Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324=<32 位随机串>`；
 * 2. 拿 cookie 的值当密钥、cookie 名当盐，算出 `Secret`；
 * 3. 之后每个老网关请求都要带上 `Secret` 头，**并且带上这个 cookie**
 *    （服务端是照着 cookie 复算的，只给头不给 cookie 一样过不了）。
 *
 * Secret 每次算出来都不一样（末尾附了一串随机数），但只要 cookie 没变就都能验过，
 * 所以这里把 cookie 与 Secret 一起缓存，过期了再取。
 */

const axios = require('axios');

const PLATFORM = '酷我音乐';
const API_HOST = 'https://www.kuwo.cn';

/** 歌单检索（老网关，要 Secret） */
const SHEET_SEARCH_API = `${API_HOST}/api/www/search/searchPlayListBykeyWord`;
/** 歌单详情（老网关，要 Secret） */
const SHEET_INFO_API = `${API_HOST}/api/www/playlist/playListInfo`;
/** 取链（新网关，不用 Secret） */
const PLAY_URL_API = `${API_HOST}/openapi/v1/www/music/playUrl`;
/** 歌词（新网关，不用 Secret） */
const LYRIC_API = `${API_HOST}/openapi/v1/www/lyric/getlyric`;
/** 单曲详情（老网关，要 Secret；openapi 上的同名接口是坏的，会 500） */
const MUSIC_INFO_API = `${API_HOST}/api/www/music/musicInfo`;

/** 服务端下发的那个 cookie 的名字，同时也是算 Secret 时的盐 */
const SECRET_COOKIE_NAME =
    'Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324';

/** 搜索一页 30 条（酷我搜索接口的默认页大小） */
const SEARCH_PAGE_SIZE = 30;
/** 歌单详情一页 50 首 */
const TRACK_PAGE_SIZE = 50;

const REQUEST_TIMEOUT = 12000;
/** cookie 与 Secret 的缓存时长（毫秒） */
const SECRET_TTL = 30 * 60 * 1000;

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36';

/* ------------------------------- Secret ------------------------------- */

/**
 * 算 Secret。
 *
 * 算法来自酷我 Web 站的请求拦截器：
 * 先用盐（cookie 名）的 charCode 拼出一串数字当密钥调度，再拿密钥的明文
 * （cookie 值）逐字符异或，末尾附上 8 位十六进制随机数。
 *
 * @param value 明文，取 cookie 的值
 * @param salt 盐，取 cookie 的名
 */
function computeSecret(value, salt) {
    const text = String(value ?? '');
    const key = String(salt ?? '');
    if (!key.length) {
        return null;
    }

    // 盐的 charCode 连成一串数字
    let schedule = '';
    for (let i = 0; i < key.length; i++) {
        schedule += key.charCodeAt(i).toString();
    }
    // 从这串数字里取 5 位当乘数
    const offset = Math.floor(schedule.length / 5);
    const multiplier = parseInt(
        schedule.charAt(offset) +
            schedule.charAt(2 * offset) +
            schedule.charAt(3 * offset) +
            schedule.charAt(4 * offset) +
            schedule.charAt(5 * offset),
    );
    const increment = Math.ceil(key.length / 2);
    const mod = Math.pow(2, 31) - 1;
    if (!(multiplier >= 2)) {
        return null;
    }

    // 末尾附一段随机数，调度初值要用它
    let random = Math.round(1e9 * Math.random()) % 1e8;
    schedule += random;
    while (schedule.length > 10) {
        schedule = (
            parseInt(schedule.substring(0, 10)) +
            parseInt(schedule.substring(10))
        ).toString();
    }
    let state = (multiplier * schedule + increment) % mod;

    // 逐字符异或
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const code = parseInt(
            text.charCodeAt(i) ^ Math.floor((state / mod) * 255),
        );
        out += code < 16 ? '0' + code.toString(16) : code.toString(16);
        state = (multiplier * state + increment) % mod;
    }

    let suffix = random.toString(16);
    while (suffix.length < 8) {
        suffix = '0' + suffix;
    }
    return out + suffix;
}

/** 从 set-cookie 里挑出指定名字的 cookie 值 */
function readCookie(setCookies, name) {
    for (const raw of setCookies || []) {
        const first = String(raw).split(';')[0];
        const index = first.indexOf('=');
        if (index <= 0) {
            continue;
        }
        if (first.slice(0, index).trim() !== name) {
            continue;
        }
        const value = first.slice(index + 1).trim();
        try {
            return decodeURIComponent(value);
        } catch (e) {
            return value;
        }
    }
    return '';
}

/** cookie + Secret 的缓存 */
let secretCache = null;
/** 正在取 cookie 的 Promise，避免并发请求各取一次 */
let secretPending = null;

async function refreshSecret() {
    const response = await axios.get(API_HOST + '/', {
        headers: { 'user-agent': USER_AGENT },
        timeout: REQUEST_TIMEOUT,
    });
    const setCookies = response?.headers?.['set-cookie'] || [];
    const cookie = readCookie(setCookies, SECRET_COOKIE_NAME);
    if (!cookie) {
        throw new Error('酷我没有下发鉴权 cookie');
    }
    const secret = computeSecret(cookie, SECRET_COOKIE_NAME);
    if (!secret) {
        throw new Error('酷我鉴权计算失败');
    }
    secretCache = { cookie, secret, at: Date.now() };
    return secretCache;
}

/** 取当前可用的 cookie 与 Secret（带缓存） */
async function getAuth() {
    if (secretCache && Date.now() - secretCache.at < SECRET_TTL) {
        return secretCache;
    }
    if (!secretPending) {
        secretPending = refreshSecret().finally(() => {
            secretPending = null;
        });
    }
    try {
        return await secretPending;
    } catch (e) {
        // 下次重试时重新取
        secretCache = null;
        throw e;
    }
}

/* ------------------------------- 请求 ------------------------------- */

/**
 * 每次请求都要带一个一次性的 reqId（uuid v1）。
 *
 * 服务端会把 reqId 当回放令牌：同一个 reqId 重复用会被判非法。
 */
let lastTimestamp = 0;
let clockSequence = 0;

function generateReqId() {
    let timestamp = Date.now();
    if (timestamp <= lastTimestamp) {
        clockSequence += 1;
        if (clockSequence > 0x0fff) {
            timestamp = lastTimestamp + 1;
            clockSequence = 0;
        }
    } else {
        clockSequence = 0;
    }
    lastTimestamp = timestamp;

    // uuid v1 的时间戳是 100 纳秒为单位、从 1582-10-15 起算
    const ts100 = timestamp + 12219292800000;
    const timeLow = (ts100 % 0x100000000).toString(16).padStart(8, '0');
    const timeMid = (Math.floor(ts100 / 0x100000000) % 0x10000)
        .toString(16)
        .padStart(4, '0');
    const timeHi = ((Math.floor(ts100 / 0x100000000000) & 0x0fff) | 0x1000)
        .toString(16)
        .padStart(4, '0');
    const clock = (0x8000 | (clockSequence & 0x3fff)).toString(16).padStart(4, '0');
    return `${timeLow}-${timeMid}-${timeHi}-${clock}-0d4f3c5c733`;
}

/** 老网关的请求：必须带 Secret 与 cookie */
async function requestWithSecret(url, params) {
    const auth = await getAuth();
    const response = await axios.get(url, {
        params: {
            ...(params || {}),
            httpsStatus: 1,
            reqId: generateReqId(),
            plat: 'web_www',
            from: '',
        },
        headers: {
            'user-agent': USER_AGENT,
            accept: 'application/json, text/plain, */*',
            referer: `${API_HOST}/`,
            Secret: auth.secret,
            cookie: `${SECRET_COOKIE_NAME}=${auth.cookie}`,
        },
        timeout: REQUEST_TIMEOUT,
    });
    return response.data;
}

/** 新网关的请求：不用 Secret */
async function requestOpenApi(url, params) {
    const response = await axios.get(url, {
        params: {
            ...(params || {}),
            httpsStatus: 1,
            reqId: generateReqId(),
            plat: 'web_www',
            from: '',
        },
        headers: {
            'user-agent': USER_AGENT,
            accept: 'application/json, text/plain, */*',
            referer: `${API_HOST}/`,
        },
        timeout: REQUEST_TIMEOUT,
    });
    return response.data;
}

/* ------------------------------- 数据转换 ------------------------------- */

/** 酷我有些字段是百分号编码的，解一下；解不了就原样返回 */
function safeDecode(value) {
    const text = String(value ?? '');
    if (!text.includes('%')) {
        return text;
    }
    try {
        return decodeURIComponent(text);
    } catch (e) {
        return text;
    }
}

function toHttps(url) {
    return typeof url === 'string' ? url.replace(/^http:\/\//, 'https://') : url;
}

function toSheetItem(sheet) {
    if (!sheet || !sheet.id) {
        return null;
    }
    return {
        id: String(sheet.id),
        platform: PLATFORM,
        title: safeDecode(sheet.name) || '',
        artist: safeDecode(sheet.userName ?? sheet.uname) || '',
        description: '',
        artwork: toHttps(sheet.img700 || sheet.img500 || sheet.img300 || sheet.img || ''),
        playCount: Number(sheet.listencnt) || 0,
        worksNum: Number(sheet.total) || 0,
    };
}

function toMusicItem(song) {
    if (!song || !song.rid) {
        return null;
    }
    return {
        id: String(song.rid),
        platform: PLATFORM,
        title: safeDecode(song.name) || '未知歌曲',
        artist: safeDecode(song.artist) || '未知歌手',
        album: safeDecode(song.album) || '',
        artwork: toHttps(song.albumpic || song.pic || song.pic120 || ''),
        duration: Math.round(Number(song.duration) || 0),
        // 酷我的会员曲：取链时会被拒，标出来免得以为是插件坏了
        isListenFee: song.isListenFee === true,
    };
}

/* ------------------------------- 插件 ------------------------------- */

module.exports = {
    platform: PLATFORM,
    version: '1.0.0',
    author: 'MusicFree',
    module: '搜索',
    description:
        '酷我音乐歌单检索：搜索页的「歌单」标签页多一个酷我来源，可直接打开歌单并在线播放',
    website: 'https://www.kuwo.cn/',
    defaultSearchType: 'sheet',
    supportedSearchType: ['sheet'],
    primaryKey: ['title', 'artist'],

    hints: {
        importMusicSheet: [
            '支持酷我歌单链接或歌单 ID',
            '例如 https://www.kuwo.cn/playlist_detail/2582722871',
        ],
        importMusicItem: [
            '支持酷我歌曲链接或歌曲 ID',
            '例如 https://www.kuwo.cn/play_detail/7285622',
        ],
    },

    /** 搜索：目前只提供歌单检索 */
    async search(query, page, type) {
        if (type !== 'sheet') {
            return { data: [], isEnd: true };
        }
        const keyword = String(query ?? '').trim();
        if (!keyword) {
            return { data: [], isEnd: true };
        }
        const current = Math.max(1, Number(page) || 1);
        const data = await requestWithSecret(SHEET_SEARCH_API, {
            key: keyword,
            pn: current,
            rn: SEARCH_PAGE_SIZE,
        });
        const list = data?.data?.list || [];
        const total = Number(data?.data?.total) || 0;
        const items = list.map(toSheetItem).filter(Boolean);
        return {
            data: items,
            isEnd: items.length === 0 || current * SEARCH_PAGE_SIZE >= total,
        };
    },

    /** 歌单详情（分页） */
    async getMusicSheetInfo(sheetItem, page) {
        const id = sheetItem?.id;
        if (!id) {
            return { sheetItem: sheetItem || {}, musicList: [], isEnd: true };
        }
        const current = Math.max(1, Number(page) || 1);
        const data = await requestWithSecret(SHEET_INFO_API, {
            pid: String(id),
            pn: current,
            rn: TRACK_PAGE_SIZE,
        });
        const detail = data?.data || {};
        const songs = detail.musicList || [];
        const total = Number(detail.total) || songs.length;
        const musicList = songs.map(toMusicItem).filter(Boolean);
        const start = (current - 1) * TRACK_PAGE_SIZE;
        return {
            sheetItem: {
                ...sheetItem,
                ...(toSheetItem(detail) || {}),
                worksNum: total,
            },
            musicList,
            isEnd: start + songs.length >= total || songs.length === 0,
        };
    },

    /** 取链 */
    async getMediaSource(musicItem) {
        const id = musicItem?.id;
        if (!id) {
            throw new Error('缺少歌曲 ID');
        }
        const data = await requestOpenApi(PLAY_URL_API, {
            mid: String(id),
            type: 'music',
        });
        const url = data?.data?.url;
        if (!url) {
            throw new Error(data?.msg || '酷我没有返回可播放地址');
        }
        return {
            url: toHttps(url),
            headers: {
                Referer: `${API_HOST}/`,
                'user-agent': USER_AGENT,
            },
            userAgent: USER_AGENT,
        };
    },

    /** 歌词 */
    async getLyric(musicItem) {
        const id = musicItem?.id;
        if (!id) {
            throw new Error('缺少歌曲 ID');
        }
        const data = await requestOpenApi(LYRIC_API, {
            musicId: String(id),
        });
        const lines = data?.data?.lrclist || [];
        if (!lines.length) {
            throw new Error('没有歌词');
        }
        const rawLrc = lines
            .map((line) => {
                const seconds = Number(line.time);
                if (!isFinite(seconds)) {
                    return null;
                }
                const minute = Math.floor(seconds / 60);
                const second = Math.floor(seconds % 60);
                const cent = Math.floor((seconds % 1) * 100);
                const tag = `[${String(minute).padStart(2, '0')}:${String(second).padStart(
                    2,
                    '0',
                )}.${String(cent).padStart(2, '0')}]`;
                return tag + safeDecode(line.lineLyric ?? '');
            })
            .filter(Boolean)
            .join('\n');
        return { rawLrc, translation: '' };
    },

    /** 导入单曲：支持酷我歌曲页链接与裸 ID */
    async importMusicItem(urlLike) {
        const id = extractId(urlLike, 'play_detail');
        if (!id) {
            throw new Error('无法识别的歌曲链接或 ID');
        }
        const data = await requestWithSecret(MUSIC_INFO_API, {
            mid: String(id),
        });
        const musicItem = toMusicItem(data?.data);
        if (!musicItem) {
            throw new Error('未找到该歌曲');
        }
        return musicItem;
    },

    /** 导入歌单：支持酷我歌单链接与裸 ID */
    async importMusicSheet(urlLike) {
        const id = extractId(urlLike, 'playlist_detail');
        if (!id) {
            throw new Error('无法识别的歌单链接或 ID');
        }
        const data = await requestWithSecret(SHEET_INFO_API, {
            pid: String(id),
            pn: 1,
            rn: TRACK_PAGE_SIZE,
        });
        const musicList = (data?.data?.musicList || []).map(toMusicItem).filter(Boolean);
        if (!musicList.length) {
            throw new Error('歌单为空，或需要登录后才能访问');
        }
        return musicList;
    },
};

/**
 * 从链接或裸 ID 里取数字 ID。
 *
 * @param urlLike 链接或 ID
 * @param marker 链接里的路径标记（play_detail / playlist_detail）
 */
function extractId(urlLike, marker) {
    const text = String(urlLike || '').trim();
    if (!text) {
        return null;
    }
    if (/^\d+$/.test(text)) {
        return text;
    }
    const matched = text.match(new RegExp(`${marker}[=/](\\d+)`));
    if (matched) {
        return matched[1];
    }
    const fallback = text.match(/(\d{4,})/);
    return fallback ? fallback[1] : null;
}
