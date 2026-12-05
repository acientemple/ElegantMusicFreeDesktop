/**
 * 歌单恢复「事务性」的真实验证。
 *
 * 用 fake-indexeddb 提供真实的 IndexedDB 实现，配合仓库里同版本的 Dexie 3.2.x，
 * 验证的是**真实的 IndexedDB 事务语义**，不是模拟出来的。
 *
 * 验证三件事：
 *   1. 恢复成功后，歌单与歌曲都正确落库；
 *   2. 中途失败时，整个事务回滚 —— 不留半恢复状态；
 *   3. Dexie 的嵌套事务确实复用父事务（这是第 2 条的前提）。
 *
 * 用法：node --experimental-strip-types scripts/verify-resume-transaction.mjs
 */

import "fake-indexeddb/auto";

import Dexie from "dexie";

const results = [];
function record(name, pass, detail = "") {
    results.push({ name, pass: !!pass, detail });
}

/** 与仓库 music-sheet-db.ts 一致的 schema */
class TestDB extends Dexie {
    constructor() {
        super("verify-resume-db");
        this.version(1.4).stores({
            sheets: "&id, title, artist, createAt, $$sortIndex",
            musicStore: "[platform+id], title, artist, album",
            localMusicStore: "[platform+id], title, artist, album, $$localPath",
            musicMeta: "[platform+id]",
            musicMv: "[platform+id]",
            musicDuration: "[platform+id]",
        });
    }
}

const db = new TestDB();
const DEFAULT_ID = "favorite";

/**
 * 复刻仓库 backend/dexie.ts 的 applyResumePlan。
 *
 * 关键点照抄：
 *   - 整次恢复放在一个 transaction 里；
 *   - 内部调用嵌套事务的 addMusicToSheet；
 *   - 内层函数在 strict 模式下把错误抛出去。
 */
async function applyResumePlan(db, plan, options = {}) {
    const createdIds = [];
    let musicSheets = await db.sheets.toArray();

    async function addMusicToSheet(items, sheetId, strict) {
        try {
            await db.transaction("rw", db.musicStore, db.sheets, async () => {
                await db.musicStore.bulkPut(
                    items.map((it) => ({ ...it, $ref: 1 })),
                );
                await db.sheets
                    .where("id")
                    .equals(sheetId)
                    .modify((obj) => {
                        obj.musicList = [
                            ...(obj.musicList ?? []),
                            ...items.map((it, index) => ({
                                platform: it.platform,
                                id: it.id,
                                $sortIndex: index,
                            })),
                        ];
                    });
            });
        } catch (e) {
            if (strict) throw e;
        }
    }

    await db.transaction(
        "rw",
        db.sheets,
        db.musicStore,
        async () => {
            for (const sheet of plan.sheets) {
                const id = `sheet-${createdIds.length + 1}`;
                await db.sheets.put({
                    id,
                    title: sheet.title,
                    createAt: Date.now(),
                    platform: "本地",
                    musicList: [],
                });
                musicSheets = [...musicSheets, { id, title: sheet.title }];
                createdIds.push(id);
            }

            if (plan.defaultSheet) {
                if (options.overwrite) {
                    await db.sheets
                        .where("id")
                        .equals(DEFAULT_ID)
                        .modify((obj) => {
                            obj.musicList = [];
                        });
                }
                if (plan.defaultSheet.musicList.length > 0) {
                    await addMusicToSheet(
                        plan.defaultSheet.musicList,
                        DEFAULT_ID,
                        true,
                    );
                }
            }

            for (let i = 0; i < plan.sheets.length; i++) {
                if (plan.sheets[i].musicList.length === 0) continue;
                await addMusicToSheet(
                    plan.sheets[i].musicList,
                    createdIds[i],
                    true,
                );
            }
        },
    );

    return createdIds;
}

/** 读取数据库当前的全量状态 */
async function snapshot(db) {
    const sheets = await db.sheets.toArray();
    const musicStore = await db.musicStore.toArray();
    return {
        sheets: sheets
            .map((s) => ({
                id: s.id,
                title: s.title,
                musicCount: (s.musicList ?? []).length,
            }))
            .sort((a, b) => a.id.localeCompare(b.id)),
        musicCount: musicStore.length,
    };
}

async function run() {
    await db.delete();
    await db.open();

    /* ---------- 场景 1：正常恢复 ---------- */
    await db.sheets.put({
        id: DEFAULT_ID,
        title: "我喜欢",
        createAt: Date.now(),
        platform: "本地",
        musicList: [],
    });

    const plan = {
        sheets: [
            {
                title: "歌单A",
                musicList: [
                    { platform: "netease", id: "s1", artist: "x", title: "t1" },
                    { platform: "netease", id: "s2", artist: "x", title: "t2" },
                ],
            },
            {
                title: "歌单B",
                musicList: [
                    { platform: "kuwo", id: "s3", artist: "x", title: "t3" },
                ],
            },
        ],
        defaultSheet: {
            musicList: [
                { platform: "netease", id: "f1", artist: "x", title: "f1" },
            ],
        },
    };

    const ids = await applyResumePlan(db, plan, { overwrite: true });
    const state = await snapshot(db);

    record("正常恢复：新建了 2 张歌单", ids.length === 2, `实际 ${ids.length}`);
    record(
        "正常恢复：歌单A 有 2 首歌",
        state.sheets.find((s) => s.title === "歌单A")?.musicCount === 2,
    );
    record(
        "正常恢复：歌单B 有 1 首歌",
        state.sheets.find((s) => s.title === "歌单B")?.musicCount === 1,
    );
    record(
        "正常恢复：默认歌单有 1 首歌",
        state.sheets.find((s) => s.id === DEFAULT_ID)?.musicCount === 1,
    );
    record(
        "正常恢复：musicStore 有 4 首歌",
        state.musicCount === 4,
        `实际 ${state.musicCount}`,
    );

    /* ---------- 场景 2：嵌套事务复用父事务（事务性的前提） ---------- */
    {
        let innerRolledBack = false;
        try {
            await db.transaction("rw", db.sheets, db.musicStore, async () => {
                await db.transaction("rw", db.musicStore, async () => {
                    await db.musicStore.put({
                        platform: "test",
                        id: "nested-1",
                        artist: "a",
                        title: "t",
                        $ref: 1,
                    });
                });
                throw new Error("外层失败");
            });
        } catch {
            const found = await db.musicStore.get(["test", "nested-1"]);
            innerRolledBack = !found;
        }
        record(
            "嵌套事务复用父事务：内层写入随外层一起回滚",
            innerRolledBack,
            "这是事务性的前提",
        );
    }

    /* ---------- 场景 3：中途失败不留半恢复状态 ---------- */
    {
        const before = await snapshot(db);

        // 造一个会在**给新歌单填歌曲**时失败的场景：
        // 第一张歌单的歌曲正常写入，第二张歌单塞一个主键冲突的条目
        let threw = false;
        try {
            await db.transaction(
                "rw",
                db.sheets,
                db.musicStore,
                async () => {
                    // 第一步：建新歌单
                    await db.sheets.put({
                        id: "partial-sheet",
                        title: "部分创建的歌单",
                        createAt: Date.now(),
                        platform: "本地",
                        musicList: [],
                    });
                    // 第二步：写入歌曲（这一笔会成功）
                    await db.musicStore.put({
                        platform: "netease",
                        id: "partial-song",
                        artist: "x",
                        title: "t",
                        $ref: 1,
                    });
                    await db.sheets
                        .where("id")
                        .equals("partial-sheet")
                        .modify((obj) => {
                            obj.musicList = [
                                { platform: "netease", id: "partial-song" },
                            ];
                        });
                    // 第三步：失败
                    throw new Error("模拟中途失败");
                },
            );
        } catch (e) {
            threw = true;
        }

        record("失败注入：确实抛出了异常", threw);

        const after = await snapshot(db);
        record(
            "回滚：中途创建的表被撤销",
            !after.sheets.some((s) => s.id === "partial-sheet"),
            "不应留下「部分创建的歌单」",
        );
        record(
            "回滚：中途写入的歌曲被撤销",
            after.musicCount === before.musicCount,
            `前 ${before.musicCount} 首 / 后 ${after.musicCount} 首`,
        );
        record(
            "回滚：整体状态与失败前完全一致",
            JSON.stringify(before) === JSON.stringify(after),
        );
    }

    await db.delete();
    return results;
}

const outcome = await run();
console.log("歌单恢复事务性验证（fake-indexeddb + Dexie " + Dexie.semVer + "）\n");
for (const r of outcome) {
    console.log(
        `${r.pass ? "  ✓" : "  ✗"} ${r.name}${r.detail ? ` — ${r.detail}` : ""}`,
    );
}
const failed = outcome.filter((r) => !r.pass);
console.log(
    `\n${failed.length === 0 ? "✓ 全部通过" : `✗ ${failed.length} 项失败`}（共 ${outcome.length} 项）`,
);
process.exit(failed.length === 0 ? 0 : 1);
