import { injectWebmDuration, readWebmDurationMs } from '../webm-duration';

const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

/** One EBML element with a 1-byte size (enough for these small fixtures). */
const el = (id: number[], data: number[]): number[] => [...id, 0x80 | data.length, ...data];

const ID_INFO = [0x15, 0x49, 0xa9, 0x66];
const ID_SEGMENT = [0x18, 0x53, 0x80, 0x67];
const EBML_HEADER = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], ascii('webm')));
const UNKNOWN_SIZE = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const TIMECODE_1MS = el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]);
const WRITING_APP = el([0x57, 0x41], ascii('Chrome'));
const TRACKS = el([0x16, 0x54, 0xae, 0x6b], [0xae, 0x83, 0xd7, 0x81, 0x01]);

const segment = (...children: number[][]): Uint8Array => new Uint8Array([...EBML_HEADER, ...ID_SEGMENT, ...UNKNOWN_SIZE, ...children.flat()]);
const info = (children: number[]): number[] => el(ID_INFO, children);
const f32 = (value: number): number[] => Array.from(new Uint8Array(new Float32Array([value]).buffer).reverse());
const f64 = (value: number): number[] => Array.from(new Uint8Array(new Float64Array([value]).buffer).reverse());

describe('injectWebmDuration existing Duration handling', () => {
  it('overwrites a 4 byte float Duration in place', () => {
    const original = segment(info([...TIMECODE_1MS, ...el([0x44, 0x89], f32(10))]), TRACKS);
    const patched = injectWebmDuration(original, 2000)!;

    expect(patched.length).toBe(original.length);
    expect(readWebmDurationMs(patched)).toBeCloseTo(2000, 3);
  });

  it('refuses a Duration whose size is neither 4 nor 8 bytes', () => {
    const original = segment(info([...TIMECODE_1MS, ...el([0x44, 0x89], [0x00, 0x01])]), TRACKS);

    expect(injectWebmDuration(original, 2000)).toBeNull();
  });
});

describe('injectWebmDuration structural refusals', () => {
  it('refuses when the EBML header size is unknown', () => {
    const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...UNKNOWN_SIZE, ...ID_SEGMENT, ...UNKNOWN_SIZE, ...info(TIMECODE_1MS)]);

    expect(injectWebmDuration(bytes, 1000)).toBeNull();
  });

  it('refuses when the element after the EBML header is not a Segment', () => {
    const bytes = new Uint8Array([...EBML_HEADER, ...el([0x16, 0x54, 0xae, 0x6b], [0xae, 0x80]), ...info(TIMECODE_1MS)]);

    expect(injectWebmDuration(bytes, 1000)).toBeNull();
  });

  it('refuses when the Segment size field is missing', () => {
    const bytes = new Uint8Array([...EBML_HEADER, ...ID_SEGMENT]);

    expect(injectWebmDuration(bytes, 1000)).toBeNull();
  });

  it('refuses when a Cluster comes before Info', () => {
    const cluster = el([0x1f, 0x43, 0xb6, 0x75], [0xe7, 0x81, 0x00]);

    expect(injectWebmDuration(segment(cluster, info(TIMECODE_1MS)), 1000)).toBeNull();
  });

  it('refuses when Cues come before Info', () => {
    expect(injectWebmDuration(segment(el([0x1c, 0x53, 0xbb, 0x6b], [0xec, 0x80]), info(TIMECODE_1MS)), 1000)).toBeNull();
  });

  it('refuses when a child before Info has an unknown size', () => {
    const bytes = new Uint8Array([...EBML_HEADER, ...ID_SEGMENT, ...UNKNOWN_SIZE, 0x16, 0x54, 0xae, 0x6b, ...UNKNOWN_SIZE]);

    expect(injectWebmDuration(bytes, 1000)).toBeNull();
  });

  it('refuses when no Info element is present', () => {
    expect(injectWebmDuration(segment(TRACKS), 1000)).toBeNull();
  });

  it('skips unrelated children and still finds Info after them', () => {
    const patched = injectWebmDuration(segment(TRACKS, info(TIMECODE_1MS)), 750)!;

    expect(readWebmDurationMs(patched)).toBeCloseTo(750, 6);
  });

  it('refuses when an Info child runs past the end of Info', () => {
    // WritingApp claims 6 bytes but Info ends after 3.
    const bytes = new Uint8Array([...EBML_HEADER, ...ID_SEGMENT, ...UNKNOWN_SIZE, ...ID_INFO, 0x80 | 5, 0x57, 0x41, 0x86, 0x43, 0x68, ...TRACKS]);

    expect(injectWebmDuration(bytes, 1000)).toBeNull();
  });

  it('refuses when an Info child has an unknown size', () => {
    const bytes = segment(info([0x57, 0x41, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]));

    expect(injectWebmDuration(bytes, 1000)).toBeNull();
  });

  it('ignores a TimecodeScale of an unsupported width and keeps the default', () => {
    const badScale = el([0x2a, 0xd7, 0xb1], [1, 2, 3, 4, 5, 6, 7]);
    const patched = injectWebmDuration(segment(info([...badScale, ...WRITING_APP])), 1234)!;
    const at = patched.findIndex((_, i) => patched[i] === 0x44 && patched[i + 1] === 0x89 && patched[i + 2] === 0x88);

    // Ticks equal milliseconds only under the default 1,000,000 ns scale (the reader itself does not skip the bad width).
    expect(new DataView(patched.buffer, patched.byteOffset + at + 3, 8).getFloat64(0)).toBe(1234);
  });
});

describe('readWebmDurationMs', () => {
  it('returns null for bytes that are not a WebM', () => {
    expect(readWebmDurationMs(new TextEncoder().encode('not a webm'))).toBeNull();
  });

  it('returns null when the EBML header size is unreadable', () => {
    expect(readWebmDurationMs(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00]))).toBeNull();
  });

  it('returns null when the element after the header is not a Segment', () => {
    expect(readWebmDurationMs(new Uint8Array([...EBML_HEADER, ...TRACKS]))).toBeNull();
  });

  it('returns null when there is no Info element', () => {
    expect(readWebmDurationMs(segment(TRACKS))).toBeNull();
  });

  it('returns null when a Segment child has an unknown size', () => {
    expect(readWebmDurationMs(new Uint8Array([...EBML_HEADER, ...ID_SEGMENT, ...UNKNOWN_SIZE, 0x16, 0x54, 0xae, 0x6b, ...UNKNOWN_SIZE]))).toBeNull();
  });

  it('returns null when Info has no Duration', () => {
    expect(readWebmDurationMs(segment(info(TIMECODE_1MS)))).toBeNull();
  });

  it('returns null when an Info child is malformed', () => {
    expect(readWebmDurationMs(segment(info([0x00, 0x00])))).toBeNull();
  });

  it('reads a 4 byte Duration', () => {
    expect(readWebmDurationMs(segment(info([...TIMECODE_1MS, ...el([0x44, 0x89], f32(1500))])))).toBeCloseTo(1500, 3);
  });

  it('reads an 8 byte Duration with a custom TimecodeScale', () => {
    const scale = el([0x2a, 0xd7, 0xb1], [0x00, 0x03, 0xe8]); // 1,000 ns ticks

    expect(readWebmDurationMs(segment(info([...scale, ...el([0x44, 0x89], f64(2_000_000))])))).toBeCloseTo(2000, 6);
  });
});
