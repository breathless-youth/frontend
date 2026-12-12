import { describe, expect, it } from "vitest";

import { pickLocaleBlock } from "../localizeNotice";

const content = `@@ko
더 안정적인 서비스를 위해
서버를 옮겨요.

@@en
We're moving to new servers.
@@ja
サーバーを移転します。
@@zh-Hant
我們正在搬遷伺服器。`;

describe("pickLocaleBlock", () => {
  it("표시가 없으면 원문을 그대로 돌려준다", () => {
    expect(pickLocaleBlock("그냥 공지\n둘째 줄", "en")).toBe("그냥 공지\n둘째 줄");
  });

  it("사용자 언어 블록만 앞뒤 공백 없이 고른다", () => {
    expect(pickLocaleBlock(content, "ja")).toBe("サーバーを移転します。");
    expect(pickLocaleBlock(content, "zh-Hant")).toBe("我們正在搬遷伺服器。");
  });

  it("블록 안의 줄바꿈은 남긴다", () => {
    expect(pickLocaleBlock(content, "ko")).toBe("더 안정적인 서비스를 위해\n서버를 옮겨요.");
  });

  it("사용자 언어 블록이 없으면 영어 블록을 고른다", () => {
    expect(pickLocaleBlock("@@ko 안녕 @@en Hello", "ja")).toBe("Hello");
  });

  it("영어 블록도 없으면 첫 블록을 고른다", () => {
    expect(pickLocaleBlock("@@ko 안녕 @@ja こんにちは", "zh-Hant")).toBe("안녕");
  });

  it("빈 블록은 없는 것으로 보고 다음 후보를 고른다", () => {
    expect(pickLocaleBlock("@@ko @@en Hello", "ko")).toBe("Hello");
    expect(pickLocaleBlock("@@ko\n\n@@ja こんにちは", "ko")).toBe("こんにちは");
  });

  it("한 줄 제목 안의 표시도 나눈다", () => {
    const title = "@@ko 12월 13일(일) 새벽 서버 점검 안내 @@en Server maintenance on Dec 13 (Sun)";
    expect(pickLocaleBlock(title, "en")).toBe("Server maintenance on Dec 13 (Sun)");
  });

  it("첫 표시 앞의 글자는 버린다", () => {
    expect(pickLocaleBlock("머리말 @@ko 안녕 @@en Hello", "ko")).toBe("안녕");
  });

  it("모르는 표시는 앞 블록의 본문으로 남긴다", () => {
    expect(pickLocaleBlock("@@ko 안녕 @@fr Bonjour", "ko")).toBe("안녕 @@fr Bonjour");
    expect(pickLocaleBlock("@@english 안녕", "en")).toBe("@@english 안녕");
  });
});
