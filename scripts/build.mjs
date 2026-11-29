import crypto from 'node:crypto';
import fs from 'fs-extra';
import esbuild from 'esbuild';

const isWatch = process.argv.includes('--watch');
const pkg = await fs.readJson('./package.json');
const extVersion = String(pkg.version || '1.0.0');
const _MUTEX_ = `b${crypto.randomBytes(6).toString('hex')}`;

const mainFrameGuardBanner = [
    'if (',
    '  (location.protocol === "http:" || location.protocol === "https:") &&',
    '  location.hostname.endsWith("bilibili.com") &&',
    '  (window.top === window.self',
    '    ? !/^(api|cm|data|log)\\./i.test(location.hostname)',
    '    : (/^(player|message|live)\\.bilibili\\.com$/i.test(location.hostname) ||',
    '       (location.hostname === "t.bilibili.com" && location.pathname.startsWith("/pages/nav/")) ||',
    '       /webplayer\\/embed|html5player|\\/festival\\/|\\/video\\/[AaBb][Vv]|passport\\.bilibili\\.com\\/login/i.test(location.href)))',
    ') {'
].join(' ');

await fs.emptyDir('./dist');
await fs.copy('./public', './dist');

const commonDefines = {
    _MUTEX_: JSON.stringify(_MUTEX_),
    __EXT_VERSION__: JSON.stringify(extVersion),
};

const swConfig = {
    entryPoints: ['src/extension/background.ts'],
    outfile: 'dist/background.js',
    target: 'chrome111',
    bundle: true,
    format: 'esm',
    treeShaking: true,
    charset: 'utf8',
    minify: !isWatch,
    sourcemap: isWatch ? 'inline' : false,
    define: {
        __EXT_VERSION__: JSON.stringify(extVersion),
    },
};

const isolatedConfig = {
    entryPoints: ['src/extension/content-isolated.ts'],
    outfile: 'dist/content-isolated.js',
    target: 'chrome111',
    bundle: true,
    format: 'iife',
    treeShaking: true,
    charset: 'utf8',
    minify: !isWatch,
    sourcemap: isWatch ? 'inline' : false,
    define: commonDefines,
};

const mainConfig = {
    entryPoints: ['src/index.ts'],
    outfile: 'dist/index.js',
    target: 'chrome111',
    bundle: true,
    format: 'iife',
    treeShaking: true,
    charset: 'utf8',
    minify: !isWatch,
    sourcemap: isWatch ? 'inline' : false,
    loader: {
        '.html': 'text',
        '.svg': 'text',
        '.css': 'text',
        '.txt': 'text',
    },
    define: commonDefines,
    inject: ['src/extension/gm-inject.ts'],
    banner: {
        js: mainFrameGuardBanner,
    },
    footer: {
        js: '}',
    },
};

if (isWatch) {
    const contexts = await Promise.all([
        esbuild.context(swConfig),
        esbuild.context(isolatedConfig),
        esbuild.context(mainConfig),
    ]);
    await Promise.all(contexts.map(ctx => ctx.watch()));
    fs.watch('./public', { recursive: true }, async () => {
        try {
            await fs.copy('./public', './dist');
        } catch (err) {
            console.error('[build] Failed to sync public assets:', err);
        }
    });
    console.log(`[build] Watching extension sources (version=${extVersion}, mutex=${_MUTEX_})...`);
} else {
    await Promise.all([
        esbuild.build(swConfig),
        esbuild.build(isolatedConfig),
        esbuild.build(mainConfig),
    ]);
    console.log(`[build] Built dist/ successfully (version=${extVersion}, mutex=${_MUTEX_}).`);
}
