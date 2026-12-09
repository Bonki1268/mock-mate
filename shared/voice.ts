/** 前端錄音的位元率；伺服器依它推算一段錄音最大合理的檔案大小（INT-13）。 */
export const VOICE_BITS_PER_SECOND = 64_000;

// 實際位元率會浮動，再加上容器（webm、mp4）的標頭與封包開銷。
const BITRATE_MARGIN = 1.5;
const CONTAINER_SLACK_BYTES = 32 * 1024;

/** 錄音 `seconds` 秒最多可能有多大。 */
export function audioByteLimit(seconds: number): number {
  return (
    Math.ceil(((seconds * VOICE_BITS_PER_SECOND) / 8) * BITRATE_MARGIN) + CONTAINER_SLACK_BYTES
  );
}
