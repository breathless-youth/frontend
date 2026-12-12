/**
 * 공지 테이블에 언어 칸이 없어 운영자가 한 칸에 `@@ko … @@en …`처럼 언어별 블록을 이어 적는다.
 * 사용자 언어 블록을 고르고, 없으면 영어, 그것도 없으면 내용이 있는 첫 블록을 쓴다. 표시가 없으면 원문 그대로다.
 */
export function pickLocaleBlock(text: string, locale: string): string {
  const parts = text.split(/@@(ko|en|ja|zh-Hant)(?![\w-])/);
  if (parts.length === 1) return text;
  const blocks = new Map<string, string>();
  for (let i = 1; i < parts.length; i += 2) {
    const block = parts[i + 1]!.trim();
    // 운영자가 SQL로 직접 넣는 값이라 빈 블록이 생기면 빈 모달 대신 다음 후보로 넘어간다.
    if (block) blocks.set(parts[i]!, block);
  }
  return blocks.get(locale) ?? blocks.get("en") ?? blocks.values().next().value ?? text;
}
