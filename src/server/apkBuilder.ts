import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const APK_PACKAGE_NAME = 'com.burg.anime';
const APK_VERSION_CODE = 241;
const APK_VERSION_NAME = '2.4.1';
const APK_MIN_SDK = 24;
const APK_TARGET_SDK = 34;

export interface UniversalApkBuildResult {
  buffer: Buffer;
  filename: string;
  packageName: string;
  versionCode: number;
  versionName: string;
  startUrl: string;
  sizeBytes: number;
  sha256: string;
  certFingerprintSha256: string;
}

// ---------------------------------------------------------------------------
// CRC32 helper (for ZIP & PNG)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(buf: Buffer): number {
  const MOD = 65521;
  let a = 1;
  let b = 0;
  for (let i = 0; i < buf.length; i += 1) {
    a = (a + buf[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

// ---------------------------------------------------------------------------
// Persistent Signing Certificate (RSA 2048 + X.509 DER)
// ---------------------------------------------------------------------------
interface SigningCredentials {
  privateKeyPem: string;
  certPem: string;
  certDer: Buffer;
  publicKeyDer: Buffer;
  certSha256: string;
}

let cachedCredentials: SigningCredentials | null = null;

function getOrCreateSigningCredentials(): SigningCredentials {
  if (cachedCredentials) return cachedCredentials;

  const keyDir = path.join(os.tmpdir(), 'burg-apk-signing-v1');
  const keyFile = path.join(keyDir, 'signing-key.pem');
  const certFile = path.join(keyDir, 'signing-cert.pem');

  fs.mkdirSync(keyDir, { recursive: true });

  if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    fs.writeFileSync(keyFile, privateKey, { mode: 0o600 });

    execFileSync('openssl', [
      'req',
      '-new',
      '-x509',
      '-key',
      keyFile,
      '-out',
      certFile,
      '-days',
      '3650',
      '-sha256',
      '-subj',
      '/CN=BURG. Streaming/O=BURG/C=US',
    ]);
  }

  const privateKeyPem = fs.readFileSync(keyFile, 'utf8');
  const certPem = fs.readFileSync(certFile, 'utf8');
  const x509 = new crypto.X509Certificate(certPem);
  const certDer = Buffer.from(x509.raw);
  const publicKeyDer = x509.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const certSha256 = crypto.createHash('sha256').update(certDer).digest('hex');

  cachedCredentials = {
    privateKeyPem,
    certPem,
    certDer,
    publicKeyDer,
    certSha256,
  };
  return cachedCredentials;
}

function createPkcs7SignatureDer(sfBytes: Buffer, creds: SigningCredentials): Buffer {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'burg-cms-'));
  try {
    const sfPath = path.join(workDir, 'CERT.SF');
    const keyPath = path.join(workDir, 'key.pem');
    const certPath = path.join(workDir, 'cert.pem');
    const outPath = path.join(workDir, 'CERT.RSA');

    fs.writeFileSync(sfPath, sfBytes);
    fs.writeFileSync(keyPath, creds.privateKeyPem, { mode: 0o600 });
    fs.writeFileSync(certPath, creds.certPem);

    execFileSync('openssl', [
      'cms',
      '-sign',
      '-binary',
      '-noattr',
      '-md',
      'sha256',
      '-in',
      sfPath,
      '-signer',
      certPath,
      '-inkey',
      keyPath,
      '-outform',
      'DER',
      '-out',
      outPath,
    ]);

    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Valid 192x192 PNG Launcher Icon (Pure Node zlib + CRC32)
// ---------------------------------------------------------------------------
function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

let cachedIconPng: Buffer | null = null;

function buildBurgLauncherIconPng(): Buffer {
  if (cachedIconPng) return cachedIconPng;

  const size = 192;
  const rowBytes = 1 + size * 4;
  const raw = Buffer.alloc(rowBytes * size);

  const radius = 38;
  for (let y = 0; y < size; y += 1) {
    const rowOff = y * rowBytes;
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < size; x += 1) {
      const px = rowOff + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(0, Math.abs(x - (size - 1) / 2) - (size / 2 - radius));
      const dy = Math.max(0, Math.abs(y - (size - 1) / 2) - (size / 2 - radius));
      const dist = Math.hypot(dx, dy);
      if (dist > radius) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Base dark obsidian background (#09090b) with subtle orange border (#f47521)
      let r = 9;
      let g = 9;
      let b = 11;
      const a = 255;

      if (dist > radius - 4) {
        r = 244;
        g = 117;
        b = 33;
      } else {
        // Draw stylized geometric "B." monogram inside
        const nx = (x - size * 0.5) / (size * 0.5); // -1..1
        const ny = (y - size * 0.5) / (size * 0.5); // -1..1

        // Left vertical stem of 'B'
        const inStem = nx >= -0.44 && nx <= -0.22 && ny >= -0.48 && ny <= 0.48;
        // Upper loop & lower loop + middle crossbar of 'B'
        const inTopBar = nx >= -0.44 && nx <= 0.14 && ny >= -0.48 && ny <= -0.28;
        const inMidBar = nx >= -0.44 && nx <= 0.14 && ny >= -0.09 && ny <= 0.09;
        const inBotBar = nx >= -0.44 && nx <= 0.16 && ny >= 0.28 && ny <= 0.48;
        const topBowlDist = Math.hypot(nx - 0.1, ny + 0.19);
        const botBowlDist = Math.hypot(nx - 0.12, ny - 0.19);
        const inTopBowl = nx >= 0.02 && topBowlDist <= 0.29 && topBowlDist >= 0.09;
        const inBotBowl = nx >= 0.02 && botBowlDist <= 0.29 && botBowlDist >= 0.09;
        // Dot '.' in white
        const dotDist = Math.hypot(nx - 0.44, ny - 0.37);
        const inDot = dotDist <= 0.11;

        if (inStem || inTopBar || inMidBar || inBotBar || inTopBowl || inBotBowl) {
          r = 244;
          g = 117;
          b = 33;
        } else if (inDot) {
          r = 255;
          g = 255;
          b = 255;
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  cachedIconPng = Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  return cachedIconPng;
}

let cachedTvBannerPng: Buffer | null = null;

function buildBurgTvBannerPng(): Buffer {
  if (cachedTvBannerPng) return cachedTvBannerPng;

  // Android TV Leanback standard xhdpi banner: 320x180 RGBA
  const width = 320;
  const height = 180;
  const rowBytes = 1 + width * 4;
  const raw = Buffer.alloc(rowBytes * height);

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * rowBytes;
    raw[rowOff] = 0;
    const ny = y / height; // 0..1
    for (let x = 0; x < width; x += 1) {
      const px = rowOff + 1 + x * 4;
      const nx = x / width; // 0..1

      // Rich obsidian backdrop with subtle ambient orange glow from bottom-left
      const glowDist = Math.hypot((nx - 0.25) * 1.3, ny - 0.55);
      const glow = Math.max(0, 1 - glowDist * 1.45);
      let r = Math.round(9 + glow * 42);
      let g = Math.round(9 + glow * 19);
      let b = Math.round(12 + glow * 4);

      // Subtle orange border inset (2px)
      if (x < 3 || x >= width - 3 || y < 3 || y >= height - 3) {
        r = 244;
        g = 117;
        b = 33;
      } else {
        // Centered circular badge + stylized geometric "B." monogram + widescreen accent bars
        const bx = (x - 108) / 48; // centered around x=108
        const by = (y - 90) / 48;
        const badgeDist = Math.hypot(bx, by);
        if (badgeDist <= 1.0 && badgeDist >= 0.88) {
          r = 244;
          g = 117;
          b = 33;
        } else if (badgeDist < 0.88) {
          const inStem = bx >= -0.4 && bx <= -0.2 && by >= -0.44 && by <= 0.44;
          const inTopBar = bx >= -0.4 && bx <= 0.12 && by >= -0.44 && by <= -0.26;
          const inMidBar = bx >= -0.4 && bx <= 0.12 && by >= -0.08 && by <= 0.08;
          const inBotBar = bx >= -0.4 && bx <= 0.14 && by >= 0.26 && by <= 0.44;
          const topBowlDist = Math.hypot(bx - 0.08, by + 0.18);
          const botBowlDist = Math.hypot(bx - 0.1, by - 0.18);
          const inTopBowl = bx >= 0.01 && topBowlDist <= 0.27 && topBowlDist >= 0.09;
          const inBotBowl = bx >= 0.01 && botBowlDist <= 0.27 && botBowlDist >= 0.09;
          const dotDist = Math.hypot(bx - 0.4, by - 0.34);
          if (inStem || inTopBar || inMidBar || inBotBar || inTopBowl || inBotBowl) {
            r = 244;
            g = 117;
            b = 33;
          } else if (dotDist <= 0.1) {
            r = 255;
            g = 255;
            b = 255;
          }
        }

        // Clean horizontal title bars beside the monogram for a pro TV card silhouette
        if (x >= 174 && x <= 268 && y >= 68 && y <= 84) {
          r = 255;
          g = 255;
          b = 255;
        } else if (x >= 174 && x <= 238 && y >= 94 && y <= 104) {
          r = 244;
          g = 117;
          b = 33;
        } else if (x >= 174 && x <= 216 && y >= 112 && y <= 118) {
          r = 161;
          g = 161;
          b = 170;
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  cachedTvBannerPng = Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  return cachedTvBannerPng;
}

// ---------------------------------------------------------------------------
// Android Binary String Pool (used in both resources.arsc and AndroidManifest.xml)
// ---------------------------------------------------------------------------
function encodeStringPoolChunk(strings: string[], utf8: boolean): Buffer {
  const stringCount = strings.length;
  const headerSize = 28;
  const offsetsSize = stringCount * 4;
  const stringsStart = headerSize + offsetsSize;

  const encodedBuffers: Buffer[] = [];
  const offsets: number[] = [];
  let currentOffset = 0;

  for (const str of strings) {
    offsets.push(currentOffset);
    let entry: Buffer;
    if (utf8) {
      const utf16Len = str.length;
      const utf8Bytes = Buffer.from(str, 'utf8');
      const lenPrefix = (len: number) =>
        len < 0x80
          ? Buffer.from([len])
          : Buffer.from([((len >> 8) & 0x7f) | 0x80, len & 0xff]);
      entry = Buffer.concat([
        lenPrefix(utf16Len),
        lenPrefix(utf8Bytes.length),
        utf8Bytes,
        Buffer.from([0]),
      ]);
    } else {
      const len = str.length;
      const strBuf = Buffer.from(str, 'utf16le');
      const lenPrefix = Buffer.alloc(len >= 0x8000 ? 4 : 2);
      if (len >= 0x8000) {
        lenPrefix.writeUInt16LE(((len >> 16) & 0x7fff) | 0x8000, 0);
        lenPrefix.writeUInt16LE(len & 0xffff, 2);
      } else {
        lenPrefix.writeUInt16LE(len, 0);
      }
      entry = Buffer.concat([lenPrefix, strBuf, Buffer.from([0, 0])]);
    }
    encodedBuffers.push(entry);
    currentOffset += entry.length;
  }

  const rawData = Buffer.concat(encodedBuffers);
  const padLen = (4 - (rawData.length % 4)) % 4;
  const paddedData = padLen > 0 ? Buffer.concat([rawData, Buffer.alloc(padLen)]) : rawData;

  const totalSize = stringsStart + paddedData.length;
  const out = Buffer.alloc(totalSize);
  out.writeUInt16LE(0x0001, 0); // RES_STRING_POOL_TYPE
  out.writeUInt16LE(headerSize, 2);
  out.writeUInt32LE(totalSize, 4);
  out.writeUInt32LE(stringCount, 8);
  out.writeUInt32LE(0, 12); // styleCount
  out.writeUInt32LE(utf8 ? 1 << 8 : 0, 16); // UTF8_FLAG = 0x100
  out.writeUInt32LE(stringsStart, 20);
  out.writeUInt32LE(0, 24); // stylesStart

  for (let i = 0; i < stringCount; i += 1) {
    out.writeUInt32LE(offsets[i], headerSize + i * 4);
  }
  paddedData.copy(out, stringsStart);
  return out;
}

// ---------------------------------------------------------------------------
// resources.arsc Builder (Package 0x7f: drawable/ic_launcher + drawable/tv_banner + string/app_name)
// ---------------------------------------------------------------------------
function buildResourcesArsc(): Buffer {
  const globalPool = encodeStringPoolChunk(
    ['res/drawable/ic_launcher.png', 'res/drawable/tv_banner.png', 'BURG.'],
    true
  );
  const typePool = encodeStringPoolChunk(['drawable', 'string'], true);
  const keyPool = encodeStringPoolChunk(['ic_launcher', 'tv_banner', 'app_name'], true);

  const buildTypeSpecChunk = (typeId: number, entryCount: number) => {
    const totalSize = 16 + entryCount * 4;
    const buf = Buffer.alloc(totalSize);
    buf.writeUInt16LE(0x0202, 0); // RES_TABLE_TYPE_SPEC_TYPE
    buf.writeUInt16LE(16, 2);
    buf.writeUInt32LE(totalSize, 4);
    buf[8] = typeId;
    buf.writeUInt32LE(entryCount, 12);
    return buf;
  };

  const buildTypeChunk = (
    typeId: number,
    entries: Array<{ keyIdx: number; globalStrIdx: number }>
  ) => {
    const headerSize = 84; // standard ResTable_type headerSize with 64-byte ResTable_config
    const entryCount = entries.length;
    const entriesStart = headerSize + entryCount * 4;
    const entrySize = 16; // ResTable_entry (8 bytes) + Res_value (8 bytes)
    const totalSize = entriesStart + entryCount * entrySize;
    const buf = Buffer.alloc(totalSize);

    buf.writeUInt16LE(0x0201, 0); // RES_TABLE_TYPE_TYPE
    buf.writeUInt16LE(headerSize, 2);
    buf.writeUInt32LE(totalSize, 4);
    buf[8] = typeId;
    buf.writeUInt32LE(entryCount, 12);
    buf.writeUInt32LE(entriesStart, 16);
    buf.writeUInt32LE(64, 20); // ResTable_config.size = 64

    entries.forEach((entry, i) => {
      buf.writeUInt32LE(i * entrySize, headerSize + i * 4);
      const off = entriesStart + i * entrySize;
      // ResTable_entry
      buf.writeUInt16LE(8, off); // size = 8
      buf.writeUInt16LE(0, off + 2); // flags = 0
      buf.writeUInt32LE(entry.keyIdx, off + 4);
      // Res_value
      buf.writeUInt16LE(8, off + 8); // size = 8
      buf[off + 10] = 0; // res0
      buf[off + 11] = 0x03; // TYPE_STRING
      buf.writeUInt32LE(entry.globalStrIdx, off + 12);
    });

    return buf;
  };

  const pkgBodyChunks = [
    typePool,
    keyPool,
    buildTypeSpecChunk(1, 2),
    buildTypeChunk(1, [
      { keyIdx: 0, globalStrIdx: 0 }, // 0x7f010000 -> drawable/ic_launcher
      { keyIdx: 1, globalStrIdx: 1 }, // 0x7f010001 -> drawable/tv_banner
    ]),
    buildTypeSpecChunk(2, 1),
    buildTypeChunk(2, [{ keyIdx: 2, globalStrIdx: 2 }]), // 0x7f020000 -> string/app_name
  ];
  const pkgBody = Buffer.concat(pkgBodyChunks);

  const pkgHeaderSize = 288;
  const pkgTotalSize = pkgHeaderSize + pkgBody.length;
  const pkgHeader = Buffer.alloc(pkgHeaderSize);
  pkgHeader.writeUInt16LE(0x0200, 0); // RES_TABLE_PACKAGE_TYPE
  pkgHeader.writeUInt16LE(pkgHeaderSize, 2);
  pkgHeader.writeUInt32LE(pkgTotalSize, 4);
  pkgHeader.writeUInt32LE(0x7f, 8); // id = 0x7f
  Buffer.from(APK_PACKAGE_NAME, 'utf16le').copy(pkgHeader, 12);
  const typeStringsOffset = pkgHeaderSize;
  const keyStringsOffset = pkgHeaderSize + typePool.length;
  pkgHeader.writeUInt32LE(typeStringsOffset, 268);
  pkgHeader.writeUInt32LE(2, 272); // lastPublicType
  pkgHeader.writeUInt32LE(keyStringsOffset, 276);
  pkgHeader.writeUInt32LE(3, 280); // lastPublicKey
  pkgHeader.writeUInt32LE(0, 284); // typeIdOffset

  const tableHeaderSize = 12;
  const totalTableSize = tableHeaderSize + globalPool.length + pkgTotalSize;
  const tableHeader = Buffer.alloc(tableHeaderSize);
  tableHeader.writeUInt16LE(0x0002, 0); // RES_TABLE_TYPE
  tableHeader.writeUInt16LE(tableHeaderSize, 2);
  tableHeader.writeUInt32LE(totalTableSize, 4);
  tableHeader.writeUInt32LE(1, 8); // packageCount = 1

  return Buffer.concat([tableHeader, globalPool, pkgHeader, pkgBody]);
}

// ---------------------------------------------------------------------------
// Android Binary XML (AndroidManifest.xml) Builder
// ---------------------------------------------------------------------------
interface XmlAttrDef {
  ns?: string;
  name: string;
  resId?: number;
  type: 'string' | 'ref' | 'int' | 'hex' | 'bool';
  value: string | number | boolean;
}

interface XmlNode {
  tag: string;
  attrs: XmlAttrDef[];
  children?: XmlNode[];
}

function buildBinaryManifestXml(): Buffer {
  const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
  const manifestTree: XmlNode = {
    tag: 'manifest',
    attrs: [
      { ns: ANDROID_NS, name: 'versionCode', resId: 0x0101021b, type: 'int', value: APK_VERSION_CODE },
      { ns: ANDROID_NS, name: 'versionName', resId: 0x0101021c, type: 'string', value: APK_VERSION_NAME },
      { ns: ANDROID_NS, name: 'compileSdkVersion', resId: 0x01010572, type: 'int', value: APK_TARGET_SDK },
      { ns: ANDROID_NS, name: 'compileSdkVersionCodename', resId: 0x01010573, type: 'string', value: '14' },
      { name: 'package', type: 'string', value: APK_PACKAGE_NAME },
    ],
    children: [
      {
        tag: 'uses-sdk',
        attrs: [
          { ns: ANDROID_NS, name: 'minSdkVersion', resId: 0x0101020c, type: 'int', value: APK_MIN_SDK },
          { ns: ANDROID_NS, name: 'targetSdkVersion', resId: 0x01010270, type: 'int', value: APK_TARGET_SDK },
        ],
      },
      {
        tag: 'uses-permission',
        attrs: [
          { ns: ANDROID_NS, name: 'name', resId: 0x01010003, type: 'string', value: 'android.permission.INTERNET' },
        ],
      },
      {
        tag: 'uses-permission',
        attrs: [
          {
            ns: ANDROID_NS,
            name: 'name',
            resId: 0x01010003,
            type: 'string',
            value: 'android.permission.ACCESS_NETWORK_STATE',
          },
        ],
      },
      {
        tag: 'uses-permission',
        attrs: [
          {
            ns: ANDROID_NS,
            name: 'name',
            resId: 0x01010003,
            type: 'string',
            value: 'android.permission.RECORD_AUDIO',
          },
        ],
      },
      {
        tag: 'uses-permission',
        attrs: [
          {
            ns: ANDROID_NS,
            name: 'name',
            resId: 0x01010003,
            type: 'string',
            value: 'android.permission.MODIFY_AUDIO_SETTINGS',
          },
        ],
      },
      {
        tag: 'uses-permission',
        attrs: [
          {
            ns: ANDROID_NS,
            name: 'name',
            resId: 0x01010003,
            type: 'string',
            value: 'android.permission.POST_NOTIFICATIONS',
          },
        ],
      },
      {
        tag: 'uses-permission',
        attrs: [
          {
            ns: ANDROID_NS,
            name: 'name',
            resId: 0x01010003,
            type: 'string',
            value: 'android.permission.VIBRATE',
          },
        ],
      },
      {
        tag: 'uses-feature',
        attrs: [
          { ns: ANDROID_NS, name: 'name', resId: 0x01010003, type: 'string', value: 'android.hardware.microphone' },
          { ns: ANDROID_NS, name: 'required', resId: 0x01010281, type: 'bool', value: false },
        ],
      },
      {
        tag: 'uses-feature',
        attrs: [
          { ns: ANDROID_NS, name: 'name', resId: 0x01010003, type: 'string', value: 'android.hardware.touchscreen' },
          { ns: ANDROID_NS, name: 'required', resId: 0x01010281, type: 'bool', value: false },
        ],
      },
      {
        tag: 'uses-feature',
        attrs: [
          { ns: ANDROID_NS, name: 'name', resId: 0x01010003, type: 'string', value: 'android.software.leanback' },
          { ns: ANDROID_NS, name: 'required', resId: 0x01010281, type: 'bool', value: false },
        ],
      },
      {
        tag: 'uses-feature',
        attrs: [
          { ns: ANDROID_NS, name: 'name', resId: 0x01010003, type: 'string', value: 'android.hardware.gamepad' },
          { ns: ANDROID_NS, name: 'required', resId: 0x01010281, type: 'bool', value: false },
        ],
      },
      {
        tag: 'application',
        attrs: [
          {
            ns: ANDROID_NS,
            name: 'theme',
            resId: 0x01010000,
            type: 'ref',
            value: 0x01030007, // @android:style/Theme.NoTitleBar.Fullscreen
          },
          { ns: ANDROID_NS, name: 'label', resId: 0x01010001, type: 'ref', value: 0x7f020000 },
          { ns: ANDROID_NS, name: 'icon', resId: 0x01010002, type: 'ref', value: 0x7f010000 },
          { ns: ANDROID_NS, name: 'banner', resId: 0x010103f2, type: 'ref', value: 0x7f010001 },
          { ns: ANDROID_NS, name: 'hardwareAccelerated', resId: 0x010102d3, type: 'bool', value: true },
          { ns: ANDROID_NS, name: 'usesCleartextTraffic', resId: 0x010104ec, type: 'bool', value: true },
        ],
        children: [
          {
            tag: 'activity',
            attrs: [
              { ns: ANDROID_NS, name: 'name', resId: 0x01010003, type: 'string', value: 'com.burg.anime.MainActivity' },
              { ns: ANDROID_NS, name: 'exported', resId: 0x01010010, type: 'bool', value: true },
              { ns: ANDROID_NS, name: 'launchMode', resId: 0x0101001d, type: 'int', value: 2 },
              {
                ns: ANDROID_NS,
                name: 'configChanges',
                resId: 0x0101001f,
                type: 'hex',
                value: 0x0fb8, // screenLayout | uiMode | smallestScreenSize | screenSize | orientation | keyboardHidden | keyboard | navigation
              },
            ],
            children: [
              {
                tag: 'intent-filter',
                attrs: [],
                children: [
                  {
                    tag: 'action',
                    attrs: [
                      {
                        ns: ANDROID_NS,
                        name: 'name',
                        resId: 0x01010003,
                        type: 'string',
                        value: 'android.intent.action.MAIN',
                      },
                    ],
                  },
                  {
                    tag: 'category',
                    attrs: [
                      {
                        ns: ANDROID_NS,
                        name: 'name',
                        resId: 0x01010003,
                        type: 'string',
                        value: 'android.intent.category.LAUNCHER',
                      },
                    ],
                  },
                  {
                    tag: 'category',
                    attrs: [
                      {
                        ns: ANDROID_NS,
                        name: 'name',
                        resId: 0x01010003,
                        type: 'string',
                        value: 'android.intent.category.LEANBACK_LAUNCHER',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  // Attribute strings with Android resource IDs must come first and match resource map indices 0..N-1.
  const resMapList: Array<{ name: string; resId: number }> = [];
  const resAttrSeen = new Set<string>();
  const otherStrings = new Set<string>(['android', ANDROID_NS]);

  const collectStrings = (node: XmlNode) => {
    otherStrings.add(node.tag);
    for (const a of node.attrs) {
      if (a.resId !== undefined) {
        if (!resAttrSeen.has(a.name)) {
          resAttrSeen.add(a.name);
          resMapList.push({ name: a.name, resId: a.resId });
        }
      } else {
        otherStrings.add(a.name);
      }
      if (a.type === 'string') {
        otherStrings.add(String(a.value));
      }
    }
    node.children?.forEach(collectStrings);
  };
  collectStrings(manifestTree);

  const stringTable: string[] = [
    ...resMapList.map((r) => r.name),
    ...Array.from(otherStrings).filter((s) => !resAttrSeen.has(s)),
  ];
  const strIdx = (s: string) => stringTable.indexOf(s);

  const stringPoolChunk = encodeStringPoolChunk(stringTable, false);

  const resMapChunk = Buffer.alloc(8 + resMapList.length * 4);
  resMapChunk.writeUInt16LE(0x0180, 0); // RES_XML_RESOURCE_MAP_TYPE
  resMapChunk.writeUInt16LE(8, 2);
  resMapChunk.writeUInt32LE(resMapChunk.length, 4);
  resMapList.forEach((r, i) => {
    resMapChunk.writeUInt32LE(r.resId, 8 + i * 4);
  });

  const makeNsChunk = (isStart: boolean) => {
    const b = Buffer.alloc(24);
    b.writeUInt16LE(isStart ? 0x0100 : 0x0101, 0); // START / END NAMESPACE
    b.writeUInt16LE(16, 2);
    b.writeUInt32LE(24, 4);
    b.writeUInt32LE(1, 8); // line
    b.writeInt32LE(-1, 12); // comment
    b.writeInt32LE(strIdx('android'), 16);
    b.writeInt32LE(strIdx(ANDROID_NS), 20);
    return b;
  };

  const chunks: Buffer[] = [stringPoolChunk, resMapChunk, makeNsChunk(true)];
  let lineNum = 2;

  const emitNode = (node: XmlNode) => {
    const line = lineNum++;
    const attrCount = node.attrs.length;
    const startLen = 36 + attrCount * 20;
    const startChunk = Buffer.alloc(startLen);
    startChunk.writeUInt16LE(0x0102, 0); // RES_XML_START_ELEMENT_TYPE
    startChunk.writeUInt16LE(16, 2);
    startChunk.writeUInt32LE(startLen, 4);
    startChunk.writeUInt32LE(line, 8);
    startChunk.writeInt32LE(-1, 12); // comment
    startChunk.writeInt32LE(-1, 16); // ns
    startChunk.writeInt32LE(strIdx(node.tag), 20);
    startChunk.writeUInt16LE(0x0014, 24); // attributeStart
    startChunk.writeUInt16LE(0x0014, 26); // attributeSize
    startChunk.writeUInt16LE(attrCount, 28);
    startChunk.writeUInt16LE(0, 30); // idIndex
    startChunk.writeUInt16LE(0, 32); // classIndex
    startChunk.writeUInt16LE(0, 34); // styleIndex

    node.attrs.forEach((a, i) => {
      const off = 36 + i * 20;
      startChunk.writeInt32LE(a.ns ? strIdx(a.ns) : -1, off);
      startChunk.writeInt32LE(strIdx(a.name), off + 4);
      const rawValIdx = a.type === 'string' ? strIdx(String(a.value)) : -1;
      startChunk.writeInt32LE(rawValIdx, off + 8);
      startChunk.writeUInt16LE(8, off + 12); // Res_value size
      startChunk[off + 14] = 0; // res0

      if (a.type === 'string') {
        startChunk[off + 15] = 0x03; // TYPE_STRING
        startChunk.writeInt32LE(rawValIdx, off + 16);
      } else if (a.type === 'ref') {
        startChunk[off + 15] = 0x01; // TYPE_REFERENCE
        startChunk.writeUInt32LE(Number(a.value) >>> 0, off + 16);
      } else if (a.type === 'int') {
        startChunk[off + 15] = 0x10; // TYPE_INT_DEC
        startChunk.writeInt32LE(Number(a.value), off + 16);
      } else if (a.type === 'hex') {
        startChunk[off + 15] = 0x11; // TYPE_INT_HEX
        startChunk.writeUInt32LE(Number(a.value) >>> 0, off + 16);
      } else {
        startChunk[off + 15] = 0x12; // TYPE_INT_BOOLEAN
        startChunk.writeUInt32LE(a.value ? 0xffffffff : 0x00000000, off + 16);
      }
    });

    chunks.push(startChunk);
    node.children?.forEach(emitNode);

    const endChunk = Buffer.alloc(24);
    endChunk.writeUInt16LE(0x0103, 0); // RES_XML_END_ELEMENT_TYPE
    endChunk.writeUInt16LE(16, 2);
    endChunk.writeUInt32LE(24, 4);
    endChunk.writeUInt32LE(line, 8);
    endChunk.writeInt32LE(-1, 12);
    endChunk.writeInt32LE(-1, 16);
    endChunk.writeInt32LE(strIdx(node.tag), 20);
    chunks.push(endChunk);
  };

  emitNode(manifestTree);
  chunks.push(makeNsChunk(false));

  const body = Buffer.concat(chunks);
  const xmlHeader = Buffer.alloc(8);
  xmlHeader.writeUInt16LE(0x0003, 0); // RES_XML_TYPE
  xmlHeader.writeUInt16LE(8, 2);
  xmlHeader.writeUInt32LE(8 + body.length, 4);

  return Buffer.concat([xmlHeader, body]);
}

// ---------------------------------------------------------------------------
// Minimal Spec-Compliant Dalvik Executable (classes.dex) Builder (DEX 035)
// ---------------------------------------------------------------------------
function encodeUleb128(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return bytes;
}

interface DexMethodSpec {
  name: string;
  ret: string;
  params: string[];
  accessFlags: number;
  registersSize: number;
  insSize: number;
  outsSize: number;
  assemble: (helpers: {
    str: (s: string) => number;
    type: (t: string) => number;
    field: (cls: string, name: string, t: string) => number;
    method: (cls: string, name: string, ret: string, params: string[]) => number;
  }) => number[]; // 16-bit code units
}

function buildClassesDex(startUrl: string): Buffer {
  const MAIN_CLASS = 'Lcom/burg/anime/MainActivity;';
  const SUPER_CLASS = 'Landroid/app/Activity;';
  const CHROME_CLIENT_CLASS = 'Lcom/burg/anime/BurgWebChromeClient;';
  const CHROME_CLIENT_SUPER = 'Landroid/webkit/WebChromeClient;';

  // Instruction opcodes helpers
  const op10x = (op: number) => [op & 0xff];
  const op11x = (op: number, vA: number) => [(op & 0xff) | ((vA & 0xff) << 8)];
  const op12x = (op: number, vA: number, vB: number) => [
    (op & 0xff) | ((vA & 0xf) << 8) | ((vB & 0xf) << 12),
  ];
  const op11n = (op: number, vA: number, lit4: number) => [
    (op & 0xff) | ((vA & 0xf) << 8) | ((lit4 & 0xf) << 12),
  ];
  const op21c = (op: number, vAA: number, idx16: number) => [
    (op & 0xff) | ((vAA & 0xff) << 8),
    idx16 & 0xffff,
  ];
  const op22c = (op: number, vA: number, vB: number, idx16: number) => [
    (op & 0xff) | ((vA & 0xf) << 8) | ((vB & 0xf) << 12),
    idx16 & 0xffff,
  ];
  const op31i = (op: number, vAA: number, val32: number) => [
    (op & 0xff) | ((vAA & 0xff) << 8),
    val32 & 0xffff,
    (val32 >>> 16) & 0xffff,
  ];
  const op21t = (op: number, vAA: number, relOff16: number) => [
    (op & 0xff) | ((vAA & 0xff) << 8),
    relOff16 & 0xffff,
  ];
  const op35c = (op: number, methodIdx: number, regs: number[]) => {
    const count = regs.length;
    const r0 = regs[0] ?? 0;
    const r1 = regs[1] ?? 0;
    const r2 = regs[2] ?? 0;
    const r3 = regs[3] ?? 0;
    const r4 = regs[4] ?? 0;
    return [
      (op & 0xff) | ((r4 & 0xf) << 8) | ((count & 0xf) << 12),
      methodIdx & 0xffff,
      (r0 & 0xf) | ((r1 & 0xf) << 4) | ((r2 & 0xf) << 8) | ((r3 & 0xf) << 12),
    ];
  };

  // Register plan:
  // Methods across MainActivity & BurgWebChromeClient are defined concisely below.
  interface ClassMethodSpec extends DexMethodSpec {
    cls: string;
  }
  const methodsSpec: ClassMethodSpec[] = [
    {
      cls: MAIN_CLASS,
      name: '<init>',
      ret: 'V',
      params: [],
      accessFlags: 0x10001, // ACC_PUBLIC | ACC_CONSTRUCTOR
      registersSize: 1, // p0 = v0
      insSize: 1,
      outsSize: 1,
      assemble: ({ method }) => [
        // invoke-direct {v0}, Activity.<init>()V
        ...op35c(0x70, method(SUPER_CLASS, '<init>', 'V', []), [0]),
        // return-void
        ...op10x(0x0e),
      ],
    },
    {
      cls: MAIN_CLASS,
      name: 'onBackPressed',
      ret: 'V',
      params: [],
      accessFlags: 0x0001, // ACC_PUBLIC
      registersSize: 3, // locals v0, v1; p0 = v2
      insSize: 1,
      outsSize: 1,
      assemble: ({ field, method }) => {
        const wvField = field(MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
        const canGoBack = method('Landroid/webkit/WebView;', 'canGoBack', 'Z', []);
        const goBack = method('Landroid/webkit/WebView;', 'goBack', 'V', []);
        const superBack = method(SUPER_CLASS, 'onBackPressed', 'V', []);

        const insns: number[] = [];
        // iget-object v0, v2 (p0), MainActivity.webView
        insns.push(...op22c(0x54, 0, 2, wvField));
        const ifNullIdx = insns.length;
        // if-eqz v0, +superLabel (patched below)
        insns.push(...op21t(0x38, 0, 0));
        // invoke-virtual {v0}, WebView.canGoBack()Z
        insns.push(...op35c(0x6e, canGoBack, [0]));
        // move-result v1
        insns.push(...op11x(0x0a, 1));
        const ifCantGoBackIdx = insns.length;
        // if-eqz v1, +superLabel (patched below)
        insns.push(...op21t(0x38, 1, 0));
        // invoke-virtual {v0}, WebView.goBack()V
        insns.push(...op35c(0x6e, goBack, [0]));
        // return-void
        insns.push(...op10x(0x0e));

        const superLabel = insns.length;
        insns[ifNullIdx + 1] = (superLabel - ifNullIdx) & 0xffff;
        insns[ifCantGoBackIdx + 1] = (superLabel - ifCantGoBackIdx) & 0xffff;

        // invoke-super {v2}, Activity.onBackPressed()V
        insns.push(...op35c(0x6f, superBack, [2]));
        // return-void
        insns.push(...op10x(0x0e));
        return insns;
      },
    },
    {
      cls: MAIN_CLASS,
      name: 'onCreate',
      ret: 'V',
      params: ['Landroid/os/Bundle;'],
      accessFlags: 0x0004, // ACC_PROTECTED
      registersSize: 7, // locals v0..v4; p0=v5, p1=v6
      insSize: 2,
      outsSize: 3,
      assemble: ({ str, type, field, method }) => {
        const superOnCreate = method(SUPER_CLASS, 'onCreate', 'V', ['Landroid/os/Bundle;']);
        const wvCtor = method('Landroid/webkit/WebView;', '<init>', 'V', ['Landroid/content/Context;']);
        const wvField = field(MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
        const setBgColor = method('Landroid/webkit/WebView;', 'setBackgroundColor', 'V', ['I']);
        const getSettings = method('Landroid/webkit/WebView;', 'getSettings', 'Landroid/webkit/WebSettings;', []);
        const setJsEnabled = method('Landroid/webkit/WebSettings;', 'setJavaScriptEnabled', 'V', ['Z']);
        const setJsCanOpenWin = method(
          'Landroid/webkit/WebSettings;',
          'setJavaScriptCanOpenWindowsAutomatically',
          'V',
          ['Z']
        );
        const setDomStorage = method('Landroid/webkit/WebSettings;', 'setDomStorageEnabled', 'V', ['Z']);
        const setDatabase = method('Landroid/webkit/WebSettings;', 'setDatabaseEnabled', 'V', ['Z']);
        const setWideViewport = method('Landroid/webkit/WebSettings;', 'setUseWideViewPort', 'V', ['Z']);
        const setOverview = method('Landroid/webkit/WebSettings;', 'setLoadWithOverviewMode', 'V', ['Z']);
        const setMediaGesture = method(
          'Landroid/webkit/WebSettings;',
          'setMediaPlaybackRequiresUserGesture',
          'V',
          ['Z']
        );
        const setMixedContent = method('Landroid/webkit/WebSettings;', 'setMixedContentMode', 'V', ['I']);
        const getUserAgent = method('Landroid/webkit/WebSettings;', 'getUserAgentString', 'Ljava/lang/String;', []);
        const setUserAgent = method('Landroid/webkit/WebSettings;', 'setUserAgentString', 'V', [
          'Ljava/lang/String;',
        ]);
        const strConcat = method('Ljava/lang/String;', 'concat', 'Ljava/lang/String;', ['Ljava/lang/String;']);
        const wvcCtor = method('Landroid/webkit/WebViewClient;', '<init>', 'V', []);
        const setWvc = method('Landroid/webkit/WebView;', 'setWebViewClient', 'V', [
          'Landroid/webkit/WebViewClient;',
        ]);
        const wccCtor = method(CHROME_CLIENT_CLASS, '<init>', 'V', []);
        const setWcc = method('Landroid/webkit/WebView;', 'setWebChromeClient', 'V', [
          CHROME_CLIENT_SUPER,
        ]);
        const addJsIf = method('Landroid/webkit/WebView;', 'addJavascriptInterface', 'V', [
          'Ljava/lang/Object;',
          'Ljava/lang/String;',
        ]);
        const setFocusable = method('Landroid/webkit/WebView;', 'setFocusable', 'V', ['Z']);
        const setFocusableInTouch = method('Landroid/webkit/WebView;', 'setFocusableInTouchMode', 'V', ['Z']);
        const setKeepScreenOn = method('Landroid/webkit/WebView;', 'setKeepScreenOn', 'V', ['Z']);
        const requestFocus = method('Landroid/webkit/WebView;', 'requestFocus', 'Z', []);
        const setContentView = method(SUPER_CLASS, 'setContentView', 'V', ['Landroid/view/View;']);
        const loadUrl = method('Landroid/webkit/WebView;', 'loadUrl', 'V', ['Ljava/lang/String;']);

        const insns: number[] = [];
        // super.onCreate(p1) -> p0=v5, p1=v6
        insns.push(...op35c(0x6f, superOnCreate, [5, 6]));
        // v0 = new WebView(this)
        insns.push(...op21c(0x22, 0, type('Landroid/webkit/WebView;')));
        insns.push(...op35c(0x70, wvCtor, [0, 5]));
        // this.webView = v0
        insns.push(...op22c(0x5b, 0, 5, wvField));
        // v0.setBackgroundColor(0xFF09090B)
        insns.push(...op31i(0x14, 1, 0xff09090b | 0));
        insns.push(...op35c(0x6e, setBgColor, [0, 1]));

        // v1 = v0.getSettings()
        insns.push(...op35c(0x6e, getSettings, [0]));
        insns.push(...op11x(0x0c, 1));
        // v2 = 1 (true), v3 = 0 (false)
        insns.push(...op11n(0x12, 2, 1));
        insns.push(...op11n(0x12, 3, 0));

        // Ensure Android TV WebView captures hardware D-Pad focus & keeps TV awake during playback
        insns.push(...op35c(0x6e, setFocusable, [0, 2]));
        insns.push(...op35c(0x6e, setFocusableInTouch, [0, 2]));
        insns.push(...op35c(0x6e, setKeepScreenOn, [0, 2]));

        insns.push(...op35c(0x6e, setJsEnabled, [1, 2]));
        insns.push(...op35c(0x6e, setJsCanOpenWin, [1, 2]));
        insns.push(...op35c(0x6e, setDomStorage, [1, 2]));
        insns.push(...op35c(0x6e, setDatabase, [1, 2]));
        insns.push(...op35c(0x6e, setWideViewport, [1, 2]));
        insns.push(...op35c(0x6e, setOverview, [1, 2]));
        insns.push(...op35c(0x6e, setMediaGesture, [1, 3]));
        insns.push(...op35c(0x6e, setMixedContent, [1, 3]));

        // Append custom BURG-Android-APK/2.4.1 user-agent token (with null safety check)
        insns.push(...op35c(0x6e, getUserAgent, [1]));
        insns.push(...op11x(0x0c, 4));
        const ifUaNullIdx = insns.length;
        insns.push(...op21t(0x38, 4, 0)); // if-eqz v4, skipUa
        insns.push(...op21c(0x1a, 2, str(' BURG-Android-APK/2.4.1')));
        insns.push(...op35c(0x6e, strConcat, [4, 2]));
        insns.push(...op11x(0x0c, 4));
        insns.push(...op35c(0x6e, setUserAgent, [1, 4]));
        const afterUaLabel = insns.length;
        insns[ifUaNullIdx + 1] = (afterUaLabel - ifUaNullIdx) & 0xffff;

        // WebViewClient & WebChromeClient
        insns.push(...op21c(0x22, 4, type('Landroid/webkit/WebViewClient;')));
        insns.push(...op35c(0x70, wvcCtor, [4]));
        insns.push(...op35c(0x6e, setWvc, [0, 4]));

        insns.push(...op21c(0x22, 4, type(CHROME_CLIENT_CLASS)));
        insns.push(...op35c(0x70, wccCtor, [4]));
        insns.push(...op35c(0x6e, setWcc, [0, 4]));

        // JS Bridge handle: window.BurgNativeApp
        insns.push(...op21c(0x1a, 4, str('BurgNativeApp')));
        insns.push(...op35c(0x6e, addJsIf, [0, 5, 4]));

        // setContentView(v0), loadUrl(startUrl), and immediately focus WebView for D-Pad remotes
        insns.push(...op35c(0x6e, setContentView, [5, 0]));
        insns.push(...op21c(0x1a, 4, str(startUrl)));
        insns.push(...op35c(0x6e, loadUrl, [0, 4]));
        insns.push(...op35c(0x6e, requestFocus, [0]));

        // return-void
        insns.push(...op10x(0x0e));
        return insns;
      },
    },
    {
      cls: CHROME_CLIENT_CLASS,
      name: '<init>',
      ret: 'V',
      params: [],
      accessFlags: 0x10001, // ACC_PUBLIC | ACC_CONSTRUCTOR
      registersSize: 1, // p0 = v0
      insSize: 1,
      outsSize: 1,
      assemble: ({ method }) => [
        ...op35c(0x70, method(CHROME_CLIENT_SUPER, '<init>', 'V', []), [0]),
        ...op10x(0x0e),
      ],
    },
    {
      cls: CHROME_CLIENT_CLASS,
      name: 'onPermissionRequest',
      ret: 'V',
      params: ['Landroid/webkit/PermissionRequest;'],
      accessFlags: 0x0001, // ACC_PUBLIC
      registersSize: 3, // local v0; p0 = v1, p1 = v2
      insSize: 2,
      outsSize: 2,
      assemble: ({ method }) => {
        const getResources = method('Landroid/webkit/PermissionRequest;', 'getResources', '[Ljava/lang/String;', []);
        const grantPerm = method('Landroid/webkit/PermissionRequest;', 'grant', 'V', ['[Ljava/lang/String;']);
        const insns: number[] = [];
        const ifNullIdx = insns.length;
        // if-eqz v2, +retLabel (patched below)
        insns.push(...op21t(0x38, 2, 0));
        // v0 = p1.getResources()
        insns.push(...op35c(0x6e, getResources, [2]));
        insns.push(...op11x(0x0c, 0));
        // p1.grant(v0)
        insns.push(...op35c(0x6e, grantPerm, [2, 0]));
        const retLabel = insns.length;
        insns[ifNullIdx + 1] = (retLabel - ifNullIdx) & 0xffff;
        insns.push(...op10x(0x0e));
        return insns;
      },
    },
  ];

  // Collect all symbols first via a dry symbol registration pass
  const stringSet = new Set<string>([
    MAIN_CLASS,
    SUPER_CLASS,
    CHROME_CLIENT_CLASS,
    CHROME_CLIENT_SUPER,
    'BurgNativeApp',
    ' BURG-Android-APK/2.4.1',
    startUrl,
    'webView',
    'Landroid/webkit/WebView;',
  ]);
  const typeSet = new Set<string>([
    MAIN_CLASS,
    SUPER_CLASS,
    CHROME_CLIENT_CLASS,
    CHROME_CLIENT_SUPER,
    'Landroid/webkit/WebView;',
  ]);
  const protoKeySet = new Map<string, { ret: string; params: string[]; shorty: string }>();
  const fieldKeySet = new Map<string, { cls: string; name: string; t: string }>();
  const methodKeySet = new Map<string, { cls: string; name: string; ret: string; params: string[] }>();

  const toShortyChar = (t: string) => (t.startsWith('L') || t.startsWith('[') ? 'L' : t);
  const addType = (t: string) => {
    stringSet.add(t);
    typeSet.add(t);
  };
  const addProto = (ret: string, params: string[]) => {
    addType(ret);
    params.forEach(addType);
    const shorty = toShortyChar(ret) + params.map(toShortyChar).join('');
    stringSet.add(shorty);
    const key = `${ret}(${params.join(',')})`;
    if (!protoKeySet.has(key)) protoKeySet.set(key, { ret, params, shorty });
  };
  const addField = (cls: string, name: string, t: string) => {
    addType(cls);
    addType(t);
    stringSet.add(name);
    const key = `${cls}->${name}:${t}`;
    if (!fieldKeySet.has(key)) fieldKeySet.set(key, { cls, name, t });
  };
  const addMethod = (cls: string, name: string, ret: string, params: string[]) => {
    addType(cls);
    addProto(ret, params);
    stringSet.add(name);
    const key = `${cls}->${name}(${params.join(',')})${ret}`;
    if (!methodKeySet.has(key)) methodKeySet.set(key, { cls, name, ret, params });
  };

  addField(MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
  for (const m of methodsSpec) {
    addMethod(m.cls, m.name, m.ret, m.params);
    m.assemble({
      str: (s) => {
        stringSet.add(s);
        return 0;
      },
      type: (t) => {
        addType(t);
        return 0;
      },
      field: (cls, name, t) => {
        addField(cls, name, t);
        return 0;
      },
      method: (cls, name, ret, params) => {
        addMethod(cls, name, ret, params);
        return 0;
      },
    });
  }

  // DEX requires exact lexicographical UTF-16 sorting of strings
  const compareStrings = (a: string, b: string) => {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
      const ca = a.charCodeAt(i);
      const cb = b.charCodeAt(i);
      if (ca !== cb) return ca - cb;
    }
    return a.length - b.length;
  };

  const strings = Array.from(stringSet).sort(compareStrings);
  const strIdx = (s: string) => strings.indexOf(s);

  const types = Array.from(typeSet).sort((a, b) => strIdx(a) - strIdx(b));
  const typeIdx = (t: string) => types.indexOf(t);

  const protos = Array.from(protoKeySet.values()).sort((a, b) => {
    const rDiff = typeIdx(a.ret) - typeIdx(b.ret);
    if (rDiff !== 0) return rDiff;
    const len = Math.min(a.params.length, b.params.length);
    for (let i = 0; i < len; i += 1) {
      const pDiff = typeIdx(a.params[i]) - typeIdx(b.params[i]);
      if (pDiff !== 0) return pDiff;
    }
    return a.params.length - b.params.length;
  });
  const protoIdx = (ret: string, params: string[]) =>
    protos.findIndex(
      (p) => p.ret === ret && p.params.length === params.length && p.params.every((v, i) => v === params[i])
    );

  const fields = Array.from(fieldKeySet.values()).sort((a, b) => {
    const c = typeIdx(a.cls) - typeIdx(b.cls);
    if (c !== 0) return c;
    const n = strIdx(a.name) - strIdx(b.name);
    if (n !== 0) return n;
    return typeIdx(a.t) - typeIdx(b.t);
  });
  const fieldIdx = (cls: string, name: string, t: string) =>
    fields.findIndex((f) => f.cls === cls && f.name === name && f.t === t);

  const methods = Array.from(methodKeySet.values()).sort((a, b) => {
    const c = typeIdx(a.cls) - typeIdx(b.cls);
    if (c !== 0) return c;
    const n = strIdx(a.name) - strIdx(b.name);
    if (n !== 0) return n;
    return protoIdx(a.ret, a.params) - protoIdx(b.ret, b.params);
  });
  const methodIdx = (cls: string, name: string, ret: string, params: string[]) =>
    methods.findIndex(
      (m) =>
        m.cls === cls &&
        m.name === name &&
        m.ret === ret &&
        m.params.length === params.length &&
        m.params.every((v, i) => v === params[i])
    );

  // Assemble methods with real indices now
  const compiledMethods = methodsSpec.map((spec) => {
    const insns = spec.assemble({
      str: strIdx,
      type: typeIdx,
      field: fieldIdx,
      method: methodIdx,
    });
    return {
      spec,
      dexMethodIdx: methodIdx(spec.cls, spec.name, spec.ret, spec.params),
      insns,
    };
  });

  const mainDirectMethods = compiledMethods
    .filter((m) => m.spec.cls === MAIN_CLASS && m.spec.name === '<init>')
    .sort((a, b) => a.dexMethodIdx - b.dexMethodIdx);
  const mainVirtualMethods = compiledMethods
    .filter((m) => m.spec.cls === MAIN_CLASS && m.spec.name !== '<init>')
    .sort((a, b) => a.dexMethodIdx - b.dexMethodIdx);

  const chromeDirectMethods = compiledMethods
    .filter((m) => m.spec.cls === CHROME_CLIENT_CLASS && m.spec.name === '<init>')
    .sort((a, b) => a.dexMethodIdx - b.dexMethodIdx);
  const chromeVirtualMethods = compiledMethods
    .filter((m) => m.spec.cls === CHROME_CLIENT_CLASS && m.spec.name !== '<init>')
    .sort((a, b) => a.dexMethodIdx - b.dexMethodIdx);

  // Layout DEX sections after header (0x70 = 112 bytes)
  const HEADER_SIZE = 0x70;
  const stringIdsOff = HEADER_SIZE;
  const typeIdsOff = stringIdsOff + strings.length * 4;
  const protoIdsOff = typeIdsOff + types.length * 4;
  const fieldIdsOff = protoIdsOff + protos.length * 12;
  const methodIdsOff = fieldIdsOff + fields.length * 8;
  const classDefsOff = methodIdsOff + methods.length * 8;
  const dataOff = classDefsOff + 32 * 2; // 2 class_defs

  const dataChunks: Buffer[] = [];
  let dataCursor = dataOff;

  const alignData4 = () => {
    const pad = (4 - (dataCursor % 4)) % 4;
    if (pad > 0) {
      dataChunks.push(Buffer.alloc(pad));
      dataCursor += pad;
    }
  };
  const pushData = (b: Buffer) => {
    const off = dataCursor;
    dataChunks.push(b);
    dataCursor += b.length;
    return off;
  };

  // 1) type_list items for protos with parameters (4-byte aligned)
  const protoParamOffs = new Map<number, number>();
  protos.forEach((p, idx) => {
    if (p.params.length === 0) {
      protoParamOffs.set(idx, 0);
      return;
    }
    alignData4();
    const buf = Buffer.alloc(4 + p.params.length * 2);
    buf.writeUInt32LE(p.params.length, 0);
    p.params.forEach((pt, j) => buf.writeUInt16LE(typeIdx(pt), 4 + j * 2));
    protoParamOffs.set(idx, pushData(buf));
  });

  // 2) code_item items (4-byte aligned)
  const methodCodeOffs = new Map<number, number>();
  for (const cm of [...mainDirectMethods, ...mainVirtualMethods, ...chromeDirectMethods, ...chromeVirtualMethods]) {
    alignData4();
    const codeBuf = Buffer.alloc(16 + cm.insns.length * 2);
    codeBuf.writeUInt16LE(cm.spec.registersSize, 0);
    codeBuf.writeUInt16LE(cm.spec.insSize, 2);
    codeBuf.writeUInt16LE(cm.spec.outsSize, 4);
    codeBuf.writeUInt16LE(0, 6); // tries_size
    codeBuf.writeUInt32LE(0, 8); // debug_info_off
    codeBuf.writeUInt32LE(cm.insns.length, 12);
    cm.insns.forEach((word, i) => codeBuf.writeUInt16LE(word & 0xffff, 16 + i * 2));
    methodCodeOffs.set(cm.dexMethodIdx, pushData(codeBuf));
  }

  // 3) string_data_item items
  const stringDataOffs = strings.map((s) => {
    const bytes = Buffer.from(s, 'utf8');
    const lenPrefix = encodeUleb128(s.length);
    const entry = Buffer.concat([Buffer.from(lenPrefix), bytes, Buffer.from([0])]);
    return pushData(entry);
  });

  // 4a) MainActivity class_data_item (0 static, 1 instance field, 1 direct method, 2 virtual methods)
  const mainClassDataBytes: number[] = [
    ...encodeUleb128(0),
    ...encodeUleb128(1),
    ...encodeUleb128(mainDirectMethods.length),
    ...encodeUleb128(mainVirtualMethods.length),
    ...encodeUleb128(fieldIdx(MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;')),
    ...encodeUleb128(0x0002), // ACC_PRIVATE
  ];
  let prevM = 0;
  for (const dm of mainDirectMethods) {
    mainClassDataBytes.push(...encodeUleb128(dm.dexMethodIdx - prevM));
    mainClassDataBytes.push(...encodeUleb128(dm.spec.accessFlags));
    mainClassDataBytes.push(...encodeUleb128(methodCodeOffs.get(dm.dexMethodIdx) || 0));
    prevM = dm.dexMethodIdx;
  }
  prevM = 0;
  for (const vm of mainVirtualMethods) {
    mainClassDataBytes.push(...encodeUleb128(vm.dexMethodIdx - prevM));
    mainClassDataBytes.push(...encodeUleb128(vm.spec.accessFlags));
    mainClassDataBytes.push(...encodeUleb128(methodCodeOffs.get(vm.dexMethodIdx) || 0));
    prevM = vm.dexMethodIdx;
  }
  const mainClassDataOff = pushData(Buffer.from(mainClassDataBytes));

  // 4b) BurgWebChromeClient class_data_item (0 static, 0 instance fields, 1 direct method, 1 virtual method)
  const chromeClassDataBytes: number[] = [
    ...encodeUleb128(0),
    ...encodeUleb128(0),
    ...encodeUleb128(chromeDirectMethods.length),
    ...encodeUleb128(chromeVirtualMethods.length),
  ];
  prevM = 0;
  for (const dm of chromeDirectMethods) {
    chromeClassDataBytes.push(...encodeUleb128(dm.dexMethodIdx - prevM));
    chromeClassDataBytes.push(...encodeUleb128(dm.spec.accessFlags));
    chromeClassDataBytes.push(...encodeUleb128(methodCodeOffs.get(dm.dexMethodIdx) || 0));
    prevM = dm.dexMethodIdx;
  }
  prevM = 0;
  for (const vm of chromeVirtualMethods) {
    chromeClassDataBytes.push(...encodeUleb128(vm.dexMethodIdx - prevM));
    chromeClassDataBytes.push(...encodeUleb128(vm.spec.accessFlags));
    chromeClassDataBytes.push(...encodeUleb128(methodCodeOffs.get(vm.dexMethodIdx) || 0));
    prevM = vm.dexMethodIdx;
  }
  const chromeClassDataOff = pushData(Buffer.from(chromeClassDataBytes));

  // 5) map_list (4-byte aligned)
  alignData4();
  const mapEntries: Array<{ type: number; size: number; off: number }> = [
    { type: 0x0000, size: 1, off: 0 }, // TYPE_HEADER_ITEM
    { type: 0x0001, size: strings.length, off: stringIdsOff },
    { type: 0x0002, size: types.length, off: typeIdsOff },
    { type: 0x0003, size: protos.length, off: protoIdsOff },
    { type: 0x0004, size: fields.length, off: fieldIdsOff },
    { type: 0x0005, size: methods.length, off: methodIdsOff },
    { type: 0x0006, size: 2, off: classDefsOff },
    { type: 0x1001, size: Array.from(protoParamOffs.values()).filter((o) => o > 0).length, off: dataOff },
    { type: 0x2000, size: 2, off: mainClassDataOff },
    { type: 0x2001, size: compiledMethods.length, off: Array.from(methodCodeOffs.values())[0] || dataOff },
    { type: 0x2002, size: strings.length, off: stringDataOffs[0] || dataOff },
  ];
  const mapOff = dataCursor;
  // map_item size is 12 bytes, map_list starts with uint32 count + items + placeholder for map_list itself
  mapEntries.push({ type: 0x1000, size: 1, off: mapOff });
  const mapBuf = Buffer.alloc(4 + mapEntries.length * 12);
  mapBuf.writeUInt32LE(mapEntries.length, 0);
  mapEntries.forEach((me, i) => {
    const o = 4 + i * 12;
    mapBuf.writeUInt16LE(me.type, o);
    mapBuf.writeUInt16LE(0, o + 2);
    mapBuf.writeUInt32LE(me.size, o + 4);
    mapBuf.writeUInt32LE(me.off, o + 8);
  });
  pushData(mapBuf);

  const fileSize = dataCursor;
  const dex = Buffer.alloc(fileSize);

  // Header
  Buffer.from('dex\n035\0', 'ascii').copy(dex, 0);
  dex.writeUInt32LE(fileSize, 32);
  dex.writeUInt32LE(HEADER_SIZE, 36);
  dex.writeUInt32LE(0x12345678, 40);
  dex.writeUInt32LE(0, 44); // link_size
  dex.writeUInt32LE(0, 48); // link_off
  dex.writeUInt32LE(mapOff, 52);
  dex.writeUInt32LE(strings.length, 56);
  dex.writeUInt32LE(stringIdsOff, 60);
  dex.writeUInt32LE(types.length, 64);
  dex.writeUInt32LE(typeIdsOff, 68);
  dex.writeUInt32LE(protos.length, 72);
  dex.writeUInt32LE(protoIdsOff, 76);
  dex.writeUInt32LE(fields.length, 80);
  dex.writeUInt32LE(fieldIdsOff, 84);
  dex.writeUInt32LE(methods.length, 88);
  dex.writeUInt32LE(methodIdsOff, 92);
  dex.writeUInt32LE(2, 96); // class_defs_size
  dex.writeUInt32LE(classDefsOff, 100);
  dex.writeUInt32LE(fileSize - dataOff, 104); // data_size
  dex.writeUInt32LE(dataOff, 108);

  stringDataOffs.forEach((off, i) => dex.writeUInt32LE(off, stringIdsOff + i * 4));
  types.forEach((t, i) => dex.writeUInt32LE(strIdx(t), typeIdsOff + i * 4));
  protos.forEach((p, i) => {
    const o = protoIdsOff + i * 12;
    dex.writeUInt32LE(strIdx(p.shorty), o);
    dex.writeUInt32LE(typeIdx(p.ret), o + 4);
    dex.writeUInt32LE(protoParamOffs.get(i) || 0, o + 8);
  });
  fields.forEach((f, i) => {
    const o = fieldIdsOff + i * 8;
    dex.writeUInt16LE(typeIdx(f.cls), o);
    dex.writeUInt16LE(typeIdx(f.t), o + 2);
    dex.writeUInt32LE(strIdx(f.name), o + 4);
  });
  methods.forEach((m, i) => {
    const o = methodIdsOff + i * 8;
    dex.writeUInt16LE(typeIdx(m.cls), o);
    dex.writeUInt16LE(protoIdx(m.ret, m.params), o + 2);
    dex.writeUInt32LE(strIdx(m.name), o + 4);
  });

  // class_def_item[0]: MainActivity
  dex.writeUInt32LE(typeIdx(MAIN_CLASS), classDefsOff);
  dex.writeUInt32LE(0x0001, classDefsOff + 4); // ACC_PUBLIC
  dex.writeUInt32LE(typeIdx(SUPER_CLASS), classDefsOff + 8);
  dex.writeUInt32LE(0xffffffff, classDefsOff + 12); // NO_INDEX interfaces
  dex.writeUInt32LE(0xffffffff, classDefsOff + 16); // NO_INDEX source file
  dex.writeUInt32LE(0, classDefsOff + 20); // annotations_off
  dex.writeUInt32LE(mainClassDataOff, classDefsOff + 24);
  dex.writeUInt32LE(0, classDefsOff + 28); // static_values_off

  // class_def_item[1]: BurgWebChromeClient
  const chromeDefOff = classDefsOff + 32;
  dex.writeUInt32LE(typeIdx(CHROME_CLIENT_CLASS), chromeDefOff);
  dex.writeUInt32LE(0x0001, chromeDefOff + 4); // ACC_PUBLIC
  dex.writeUInt32LE(typeIdx(CHROME_CLIENT_SUPER), chromeDefOff + 8);
  dex.writeUInt32LE(0xffffffff, chromeDefOff + 12); // NO_INDEX interfaces
  dex.writeUInt32LE(0xffffffff, chromeDefOff + 16); // NO_INDEX source file
  dex.writeUInt32LE(0, chromeDefOff + 20); // annotations_off
  dex.writeUInt32LE(chromeClassDataOff, chromeDefOff + 24);
  dex.writeUInt32LE(0, chromeDefOff + 28); // static_values_off

  Buffer.concat(dataChunks).copy(dex, dataOff);

  // Finalize SHA-1 signature (bytes 32..end) and Adler-32 checksum (bytes 12..end)
  const sha1 = crypto.createHash('sha1').update(dex.subarray(32)).digest();
  sha1.copy(dex, 12);
  dex.writeUInt32LE(adler32(dex.subarray(12)), 8);

  return dex;
}

// ---------------------------------------------------------------------------
// ZipAlign-ed ZIP + v1 JAR Signature + v2 APK Signature Scheme Builder
// ---------------------------------------------------------------------------
interface ApkZipEntry {
  name: string;
  data: Buffer;
  compress: boolean;
}

function uint32Le(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

function lenPrefixed(buf: Buffer): Buffer {
  return Buffer.concat([uint32Le(buf.length), buf]);
}

function computeApkV2ContentDigest(entriesData: Buffer, centralDir: Buffer, eocdForDigest: Buffer): Buffer {
  const chunkSize = 1024 * 1024; // 1MB chunks per AOSP APK Signature Scheme v2 spec
  const chunkDigests: Buffer[] = [];

  const feedSection = (buf: Buffer) => {
    if (buf.length === 0) return;
    for (let off = 0; off < buf.length; off += chunkSize) {
      const slice = buf.subarray(off, Math.min(off + chunkSize, buf.length));
      const h = crypto.createHash('sha256');
      h.update(Buffer.from([0xa5]));
      h.update(uint32Le(slice.length));
      h.update(slice);
      chunkDigests.push(h.digest());
    }
  };

  feedSection(entriesData);
  feedSection(centralDir);
  feedSection(eocdForDigest);

  const top = crypto.createHash('sha256');
  top.update(Buffer.from([0x5a]));
  top.update(uint32Le(chunkDigests.length));
  for (const d of chunkDigests) {
    top.update(d);
  }
  return top.digest();
}

function buildSignedApkArchive(rawEntries: ApkZipEntry[], creds: SigningCredentials): Buffer {
  // Generate v1 JAR signature files: MANIFEST.MF, CERT.SF, CERT.RSA
  const manifestLines = ['Manifest-Version: 1.0', 'Created-By: BURG APK Builder 2.4.1', ''];
  for (const e of rawEntries) {
    const digestB64 = crypto.createHash('sha256').update(e.data).digest('base64');
    manifestLines.push(`Name: ${e.name}`);
    manifestLines.push(`SHA-256-Digest: ${digestB64}`);
    manifestLines.push('');
  }
  const manifestMf = Buffer.from(manifestLines.join('\r\n'), 'utf8');
  const manifestSha256B64 = crypto.createHash('sha256').update(manifestMf).digest('base64');

  const sfLines = [
    'Signature-Version: 1.0',
    'Created-By: BURG APK Builder 2.4.1',
    `SHA-256-Digest-Manifest: ${manifestSha256B64}`,
    'X-Android-APK-Signed: 2',
    '',
  ];
  for (const e of rawEntries) {
    const digestB64 = crypto.createHash('sha256').update(e.data).digest('base64');
    const sec = `Name: ${e.name}\r\nSHA-256-Digest: ${digestB64}\r\n\r\n`;
    const secDigest = crypto.createHash('sha256').update(Buffer.from(sec, 'utf8')).digest('base64');
    sfLines.push(`Name: ${e.name}`);
    sfLines.push(`SHA-256-Digest: ${secDigest}`);
    sfLines.push('');
  }
  const certSf = Buffer.from(sfLines.join('\r\n'), 'utf8');
  const certRsa = createPkcs7SignatureDer(certSf, creds);

  const allEntries: ApkZipEntry[] = [
    ...rawEntries,
    { name: 'META-INF/MANIFEST.MF', data: manifestMf, compress: true },
    { name: 'META-INF/CERT.SF', data: certSf, compress: true },
    { name: 'META-INF/CERT.RSA', data: certRsa, compress: true },
  ];

  // Build Local File Headers + Payloads (4-byte aligned for uncompressed entries like resources.arsc & PNG)
  const localParts: Buffer[] = [];
  const cdRecords: Array<{
    nameBuf: Buffer;
    crc: number;
    compressedSize: number;
    uncompressedSize: number;
    method: number;
    localHeaderOffset: number;
  }> = [];

  let cursor = 0;
  for (const entry of allEntries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crcVal = crc32(entry.data);
    let method = 0; // STORED
    let payload = entry.data;
    if (entry.compress) {
      const deflated = zlib.deflateRawSync(entry.data, { level: 6 });
      if (deflated.length < entry.data.length) {
        method = 8; // DEFLATED
        payload = deflated;
      }
    }

    // Align uncompressed entry payload start to 4-byte boundary via ZIP extra field padding
    let extraLen = 0;
    if (method === 0) {
      const headerBase = cursor + 30 + nameBuf.length;
      extraLen = (4 - (headerBase % 4)) % 4;
    }

    const lfh = Buffer.alloc(30 + nameBuf.length + extraLen);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0x5421, 12); // mod date
    lfh.writeUInt32LE(crcVal, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(entry.data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(extraLen, 28);
    nameBuf.copy(lfh, 30);

    cdRecords.push({
      nameBuf,
      crc: crcVal,
      compressedSize: payload.length,
      uncompressedSize: entry.data.length,
      method,
      localHeaderOffset: cursor,
    });

    localParts.push(lfh, payload);
    cursor += lfh.length + payload.length;
  }

  const entriesSection = Buffer.concat(localParts);

  const cdParts = cdRecords.map((rec) => {
    const cd = Buffer.alloc(46 + rec.nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(rec.method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x5421, 14);
    cd.writeUInt32LE(rec.crc, 16);
    cd.writeUInt32LE(rec.compressedSize, 20);
    cd.writeUInt32LE(rec.uncompressedSize, 24);
    cd.writeUInt16LE(rec.nameBuf.length, 28);
    cd.writeUInt16LE(0, 30); // extra len
    cd.writeUInt16LE(0, 32); // comment len
    cd.writeUInt16LE(0, 34); // disk start
    cd.writeUInt16LE(0, 36); // internal attrs
    cd.writeUInt32LE(0, 38); // external attrs
    cd.writeUInt32LE(rec.localHeaderOffset, 42);
    rec.nameBuf.copy(cd, 46);
    return cd;
  });
  const centralDir = Buffer.concat(cdParts);

  const buildEocd = (cdOffsetVal: number) => {
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(cdRecords.length, 8);
    eocd.writeUInt16LE(cdRecords.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(cdOffsetVal, 16);
    eocd.writeUInt16LE(0, 20);
    return eocd;
  };

  // Compute APK Signature Scheme v2 digest over (entriesSection, centralDir, eocdWithEntriesEndOffset)
  const SIG_ALG_RSA_PKCS1_SHA256 = 0x0104;
  const contentDigest = computeApkV2ContentDigest(
    entriesSection,
    centralDir,
    buildEocd(entriesSection.length)
  );

  const digestsSeq = lenPrefixed(
    Buffer.concat([uint32Le(SIG_ALG_RSA_PKCS1_SHA256), lenPrefixed(contentDigest)])
  );
  const certsSeq = lenPrefixed(creds.certDer);
  const additionalAttrs = Buffer.alloc(0);

  const signedDataBytes = Buffer.concat([
    lenPrefixed(digestsSeq),
    lenPrefixed(certsSeq),
    lenPrefixed(additionalAttrs),
  ]);

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signedDataBytes);
  const rawSignature = signer.sign(creds.privateKeyPem);

  const signaturesSeq = lenPrefixed(
    Buffer.concat([uint32Le(SIG_ALG_RSA_PKCS1_SHA256), lenPrefixed(rawSignature)])
  );

  const signerBlock = Buffer.concat([
    lenPrefixed(signedDataBytes),
    lenPrefixed(signaturesSeq),
    lenPrefixed(creds.publicKeyDer),
  ]);

  const apkSigSchemeV2Value = lenPrefixed(lenPrefixed(signerBlock));

  // Build APK Signing Block pair (uint64 pairLen + uint32 id + value)
  const pairBody = Buffer.concat([uint32Le(0x7109871a), apkSigSchemeV2Value]);
  const pairLenBuf = Buffer.alloc(8);
  pairLenBuf.writeBigUInt64LE(BigInt(pairBody.length), 0);
  const pairRecord = Buffer.concat([pairLenBuf, pairBody]);

  // size_of_block = pairRecord + size_of_block(uint64=8) + magic(16)
  const blockBodySize = BigInt(pairRecord.length + 8 + 16);
  const sizeHeader = Buffer.alloc(8);
  sizeHeader.writeBigUInt64LE(blockBodySize, 0);
  const sizeFooter = Buffer.alloc(8);
  sizeFooter.writeBigUInt64LE(blockBodySize, 0);
  const magic = Buffer.from('APK Sig Block 42', 'ascii');

  const apkSigningBlock = Buffer.concat([sizeHeader, pairRecord, sizeFooter, magic]);

  const finalCdOffset = entriesSection.length + apkSigningBlock.length;
  const finalEocd = buildEocd(finalCdOffset);

  return Buffer.concat([entriesSection, apkSigningBlock, centralDir, finalEocd]);
}

// ---------------------------------------------------------------------------
// Public API with In-Memory Cache per Origin
// ---------------------------------------------------------------------------
const apkCache = new Map<string, UniversalApkBuildResult>();

export function buildUniversalApk(originUrl: string): UniversalApkBuildResult {
  const normalizedOrigin = originUrl.replace(/\/+$/, '');
  const startUrl = `${normalizedOrigin}/?app_mode=apk`;

  const cached = apkCache.get(startUrl);
  if (cached) return cached;

  const creds = getOrCreateSigningCredentials();
  const manifestXml = buildBinaryManifestXml();
  const resourcesArsc = buildResourcesArsc();
  const classesDex = buildClassesDex(startUrl);
  const iconPng = buildBurgLauncherIconPng();
  const tvBannerPng = buildBurgTvBannerPng();

  const buffer = buildSignedApkArchive(
    [
      { name: 'AndroidManifest.xml', data: manifestXml, compress: true },
      { name: 'classes.dex', data: classesDex, compress: true },
      { name: 'res/drawable/ic_launcher.png', data: iconPng, compress: false },
      { name: 'res/drawable/tv_banner.png', data: tvBannerPng, compress: false },
      { name: 'resources.arsc', data: resourcesArsc, compress: false },
    ],
    creds
  );

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const result: UniversalApkBuildResult = {
    buffer,
    filename: 'BURG-Universal.apk',
    packageName: APK_PACKAGE_NAME,
    versionCode: APK_VERSION_CODE,
    versionName: APK_VERSION_NAME,
    startUrl,
    sizeBytes: buffer.length,
    sha256,
    certFingerprintSha256: creds.certSha256,
  };

  if (apkCache.size > 16) apkCache.clear();
  apkCache.set(startUrl, result);
  return result;
}
