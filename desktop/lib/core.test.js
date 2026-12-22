/* wg-companion 核心逻辑单测：node lib/core.test.js */
'use strict';
const { parseMeta, parseConf, modeLabel, commands, findWireguardExe, sanitizeTunnelName, isTunnelNameValid } = require('./core.js');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };

const b64 = s => Buffer.from(s, 'utf8').toString('base64');
/* 测试夹具只使用 RFC 5737 文档地址与虚构称呼，不写真实服务端点或用户信息。 */
const meta = { v: 1, name: '测试甲', mode: 'deny', proxy: 1, nets: ['203.0.113.0/24', '0.0.0.0/0'] };
const conf = `# wg-meta v1 ${b64(JSON.stringify(meta))}
[Interface]
PrivateKey = ABCdef123=
Address = 203.0.113.11/24
MTU = 1280
DNS = 203.0.113.1
[Peer]
PublicKey = SRVpub=
Endpoint = 203.0.113.10:51820
AllowedIPs = 203.0.113.0/24, 0.0.0.0/0
PersistentKeepalive = 25
`;

const p1 = parseConf(conf, '测试甲-wg.conf');
ok(p1.meta && p1.meta.name === '测试甲', 'wg-meta 解析：中文姓名');
ok(p1.meta.mode === 'deny' && p1.meta.proxy === 1, 'wg-meta 解析：模式与全代理');
ok(p1.name === '测试甲', '显示名取元数据姓名');
ok(p1.mode === 'proxy', '模式判定：全代理优先');
ok(p1.modeLabel === undefined && modeLabel(p1.mode) === '全代理', '模式徽章：全代理');
ok(p1.nets.length === 1 && p1.nets[0] === '203.0.113.0/24', '网段过滤 0.0.0.0/0');
ok(p1.iface.address[0] === '203.0.113.11/24' && p1.iface.dns[0] === '203.0.113.1', 'Interface 字段');
ok(p1.peer.endpoint === '203.0.113.10:51820' && p1.peer.keepalive === '25', 'Peer 字段');

/* 白名单模式 */
const p2 = parseConf(conf.replace(b64(JSON.stringify(meta)), b64(JSON.stringify({ v: 1, name: '测试乙', mode: 'allow', proxy: 0, nets: ['203.0.113.0/24', '192.0.2.5/32'] }))), 'tester-b.conf');
ok(p2.mode === 'allow' && modeLabel(p2.mode) === '白名单', '模式判定：白名单');
ok(p2.nets.includes('192.0.2.5/32'), '白名单网段展示');

/* 黑名单（proxy=0）：global 徽章 */
const p3 = parseConf(conf.replace(b64(JSON.stringify(meta)), b64(JSON.stringify({ v: 1, name: '测试丙', mode: 'deny', proxy: 0, nets: ['0.0.0.0/0'] }))), 'tester-c.conf');
ok(p3.mode === 'deny' && modeLabel(p3.mode) === '黑名单', '模式判定：黑名单');

/* 老版 wg-web conf（无 wg-meta）：peer 注释兜底；老格式只认 10.x，
   这里用综合测试保留段 10.99.99.x，与任何实际网段无关。 */
const legacy = `# 10.99.99.11 (tester-a)
[Interface]
PrivateKey = ABC=
Address = 10.99.99.11/24
[Peer]
PublicKey = S=
Endpoint = 192.0.2.10:51820
AllowedIPs = 10.99.99.0/24, 192.0.2.5/32
`;
const p4 = parseConf(legacy, 'tester-a-wg.conf');
ok(p4.name === 'tester-a', '老版注释兜底姓名');
ok(p4.mode === 'allow' && p4.nets.length === 2, '老版 conf 模式推断=白名单');

/* 完全裸 conf：文件名兜底 */
const p5 = parseConf('[Interface]\nPrivateKey=A=\n[Peer]\nPublicKey=B=\nAllowedIPs = 0.0.0.0/0\n', 'my-tunnel.conf');
ok(p5.name === 'my-tunnel' && p5.mode === 'global', '裸 conf 文件名兜底 + global 推断');

/* 命令构造 */
const w = commands.win32;
ok(w.up('C:\\t\\a.conf').cmd.endsWith('wireguard.exe') && w.up('C:\\t\\a.conf').args[1] === 'C:\\t\\a.conf', 'Win up 命令（内置路径）');
ok(w.down('a').cmd.endsWith('wireguard.exe') && w.down('a').args[1] === 'a', 'Win down 命令（内置路径）');
ok(w.status('a').args[1] === 'WireGuardTunnel$a', 'Win 服务名 WireGuardTunnel$');
ok(w.parseStatus('  STATE   : 4  RUNNING'), 'Win 状态解析 RUNNING');
ok(w.parseStatus('STATE : 1 STOPPED') === false, 'Win 状态解析 STOPPED');
const d = commands.darwin;
ok(d.up('/etc/wireguard/a.conf').cmd === 'wg-quick' && d.up('/etc/wireguard/a.conf').elevate === 'osascript', 'macOS wg-quick + 提权');
ok(d.parseStatus('interface: a\n  public key: x'), 'macOS 状态解析');
ok(findWireguardExe().length > 0, 'Win 内置 wireguard.exe 可找到');
ok(findWireguardExe().every(p => require('fs').existsSync(p)), 'Win 路径候选均真实存在');

/* 隧道名净化（浏览器 " (1)" 括号/空格/中文） */
ok(sanitizeTunnelName('203.0.113.13-wg (1)') === '203.0.113.13-wg_1', '净化：括号+空格');
ok(sanitizeTunnelName('测试甲-wg.conf') === '-wg', '净化：中文→下划线并去首尾');
ok(sanitizeTunnelName('   ') === 'tunnel', '净化：全非法→tunnel 兜底');
ok(sanitizeTunnelName('a'.repeat(40)).length === 32, '净化：截断 32 字符');
ok(isTunnelNameValid(sanitizeTunnelName('203.0.113.13-wg (1)')), '净化结果合法');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
