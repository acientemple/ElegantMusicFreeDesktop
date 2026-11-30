const fs = require('fs');
const vm = require('vm');
const axios = require('axios');

let src = fs.readFileSync('deploy/plugins/music-chart.js', 'utf8');
// 强制直连全部失败，只留「走服务端代理」那条路
src = src.replace(
    "    for (const attempt of attempts) {",
    "    for (const attempt of []) {",
);
if (!src.includes('for (const attempt of [])')) {
    throw new Error('patch failed');
}

const sandbox = {
    module: { exports: {} },
    exports: {},
    require: (n) => {
        if (n === 'axios') return axios;
        throw new Error('no module ' + n);
    },
    console,
    env: { getUserVariables: () => ({}) },
    process: { env: { PORT: '8788' } },
    setTimeout,
    clearTimeout,
    URL,
    Date,
    JSON,
    Math,
    Promise,
    Buffer,
    fetch,
};
sandbox.exports = sandbox.module.exports;
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const plugin = sandbox.module.exports;

(async () => {
    const src1 = await plugin.getMediaSource(
        {
            id: 'kg:5bab14e2381f2e8033306f8eb43faec4',
            title: '稻香 (童声版)',
            artist: '贝瓦儿歌',
        },
        'standard',
    );
    console.log('仅走服务端代理的取链结果:');
    console.log(JSON.stringify(src1).slice(0, 300));
})();
