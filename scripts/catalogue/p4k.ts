/**
 * Minimal read-only Data.p4k reader: a zip64 archive whose entries are stored
 * or Zstandard-compressed (method 100). Enough to pull UI icons out of the
 * game install; no third-party extractor needed. Encrypted entries are
 * reported as errors (none of the UI/localization files we use are encrypted).
 */
import { openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'

export interface P4kEntry {
  name: string
  method: number
  compressedSize: number
  size: number
  headerOffset: number
}

export class P4k {
  private fd: number
  readonly entries = new Map<string, P4kEntry>()

  constructor(path: string) {
    this.fd = openSync(path, 'r')
    const size = fstatSync(this.fd).size
    const tailLen = Math.min(size, 65536 + 22 + 20)
    const tail = this.read(size - tailLen, tailLen)
    const loc = lastIndexOf(tail, [0x50, 0x4b, 0x06, 0x07])
    if (loc < 0) throw new Error('Not a zip64 archive (no zip64 end-of-directory locator)')
    const eocd64 = this.read(Number(tail.readBigUInt64LE(loc + 8)), 56)
    if (eocd64.readUInt32LE(0) !== 0x06064b50) throw new Error('Bad zip64 end-of-directory record')
    const cdSize = Number(eocd64.readBigUInt64LE(40))
    const cdOffset = Number(eocd64.readBigUInt64LE(48))
    const cd = this.read(cdOffset, cdSize)

    for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; ) {
      const method = cd.readUInt16LE(p + 10)
      let compressedSize = cd.readUInt32LE(p + 20)
      let size = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      let headerOffset = cd.readUInt32LE(p + 42)
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen).replaceAll('\\', '/')
      // zip64 extended info (id 1) holds the 64-bit values that overflowed.
      for (let e = p + 46 + nameLen, end = e + extraLen; e + 4 <= end; ) {
        const id = cd.readUInt16LE(e)
        const len = cd.readUInt16LE(e + 2)
        if (id === 1) {
          let v = e + 4
          const next = () => Number(cd.readBigUInt64LE((v += 8) - 8))
          if (size === 0xffffffff) size = next()
          if (compressedSize === 0xffffffff) compressedSize = next()
          if (headerOffset === 0xffffffff) headerOffset = next()
        }
        e += 4 + len
      }
      this.entries.set(name, { name, method, compressedSize, size, headerOffset })
      p += 46 + nameLen + extraLen + commentLen
    }
  }

  /** Entry names under a folder (forward slashes, e.g. `Data/UI/...`). */
  list(prefix: string): P4kEntry[] {
    const out: P4kEntry[] = []
    for (const e of this.entries.values()) if (e.name.startsWith(prefix)) out.push(e)
    return out
  }

  extract(name: string): Buffer {
    const e = this.entries.get(name)
    if (!e) throw new Error(`Not in archive: ${name}`)
    const local = this.read(e.headerOffset, 30)
    if (local.readUInt32LE(0) !== 0x04034b50) throw new Error(`Bad local header: ${name}`)
    const dataStart = e.headerOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
    const data = this.read(dataStart, e.compressedSize)
    if (e.method === 0) return data
    if (e.method === 100) {
      try {
        return zstdDecompressSync(data)
      } catch (err) {
        throw new Error(`Cannot decompress ${name} (encrypted?): ${(err as Error).message}`)
      }
    }
    throw new Error(`Unsupported compression method ${e.method}: ${name}`)
  }

  close() {
    closeSync(this.fd)
  }

  private read(offset: number, length: number): Buffer {
    const buf = Buffer.alloc(length)
    let done = 0
    while (done < length) {
      const n = readSync(this.fd, buf, done, length - done, offset + done)
      if (n === 0) throw new Error('Unexpected end of archive')
      done += n
    }
    return buf
  }
}

function lastIndexOf(buf: Buffer, sig: number[]): number {
  for (let i = buf.length - sig.length; i >= 0; i--) if (sig.every((b, j) => buf[i + j] === b)) return i
  return -1
}
