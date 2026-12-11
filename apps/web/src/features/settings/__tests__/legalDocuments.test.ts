import { describe, expect, it } from "vitest";

import {
  effectiveDateLabel,
  type LegalDocument,
  type LegalEdit,
  PRIVACY_POLICY,
  PRIVACY_POLICY_20261218,
  PRIVACY_POLICY_20261218_EDITS,
  PRIVACY_POLICY_20261224,
  PRIVACY_POLICY_20261224_EDITS,
  reviseLegalDocument,
  selectLegalEdition,
  TERMS_OF_SERVICE,
  TERMS_OF_SERVICE_20261224,
  TERMS_OF_SERVICE_20261224_EDITS,
} from "../legalDocuments";

/**
 * 웹 원본(`/terms`·`/privacy`)의 사본이 구조적으로 성립하는지 지킨다.
 *
 * 본문 문구를 여기에 다시 적어 비교하지 않는다 — 사본의 사본이 되어 원본이 바뀌면 두 곳을 고쳐야
 * 한다. 대신 **렌더러가 의존하는 불변식**(빈 블록 없음, 키로 쓰는 값의 유일성)을 검증한다.
 * 개정 전 판이 바뀌지 않았는지 확인하는 개정 대상 문단 하나만 예외로 글자를 적는다.
 */

const DOCUMENTS: [string, LegalDocument][] = [
  ["이용약관", TERMS_OF_SERVICE],
  ["개인정보처리방침", PRIVACY_POLICY],
  ["2026년 12월 18일 개인정보처리방침", PRIVACY_POLICY_20261218],
  ["2026년 12월 24일 이용약관", TERMS_OF_SERVICE_20261224],
  ["2026년 12월 24일 개인정보처리방침", PRIVACY_POLICY_20261224],
];

function documentTexts(document: LegalDocument): string[] {
  return [
    document.intro ?? "",
    ...document.sections.flatMap((section) => [
      section.heading,
      ...section.blocks.flatMap((block) => {
        switch (block.kind) {
          case "paragraph":
            return [block.text];
          case "bullets":
            return block.items;
          case "fields":
            return block.rows.flatMap((row) => [row.label, row.value]);
        }
      }),
    ]),
  ];
}

describe.each(DOCUMENTS)("%s", (_name, document) => {
  it("제목과 시행일이 비어 있지 않다", () => {
    expect(document.title.length).toBeGreaterThan(0);
    // 시행일은 사본이 낡았는지 판별하는 기준이라 형식이 무너지면 안 된다.
    expect(document.effectiveDate).toMatch(/^\d{4}년 \d{1,2}월 \d{1,2}일$/);
  });

  it("조항이 하나 이상 있고, 모든 조항이 내용을 갖는다", () => {
    expect(document.sections.length).toBeGreaterThan(0);

    for (const section of document.sections) {
      expect(section.heading.trim()).toBe(section.heading);
      expect(section.heading.length).toBeGreaterThan(0);
      expect(section.blocks.length).toBeGreaterThan(0);
    }
  });

  it("빈 문단·빈 목록·빈 라벨이 없다", () => {
    for (const section of document.sections) {
      for (const block of section.blocks) {
        switch (block.kind) {
          case "paragraph":
            expect(block.text.length).toBeGreaterThan(0);
            break;
          case "bullets":
            expect(block.items.length).toBeGreaterThan(0);
            for (const item of block.items) {
              expect(item.length).toBeGreaterThan(0);
            }
            break;
          case "fields":
            expect(block.rows.length).toBeGreaterThan(0);
            for (const row of block.rows) {
              expect(row.label.length).toBeGreaterThan(0);
              expect(row.value.length).toBeGreaterThan(0);
            }
            break;
        }
      }
    }
  });

  /**
   * `LegalDocumentScreen`이 조항 제목·목록 항목·필드 라벨을 그대로 React 키로 쓴다.
   * 중복이 생기면 키가 충돌해 렌더가 깨지므로 데이터 쪽에서 막는다.
   */
  it("키로 쓰이는 값(조항 제목·목록 항목·필드 라벨)이 유일하다", () => {
    const headings = document.sections.map((section) => section.heading);
    expect(new Set(headings).size).toBe(headings.length);

    for (const section of document.sections) {
      for (const block of section.blocks) {
        if (block.kind === "bullets") {
          expect(new Set(block.items).size).toBe(block.items.length);
        }
        if (block.kind === "fields") {
          const labels = block.rows.map((row) => row.label);
          expect(new Set(labels).size).toBe(labels.length);
        }
      }
    }
  });

  it("본문에 마크다운 잔재가 섞여 있지 않다 (원문을 평문으로 옮긴다)", () => {
    const texts = document.sections.flatMap((section) =>
      section.blocks.flatMap((block) => {
        switch (block.kind) {
          case "paragraph":
            return [block.text];
          case "bullets":
            return block.items;
          case "fields":
            return block.rows.flatMap((row) => [row.label, row.value]);
        }
      }),
    );

    for (const text of texts) {
      // 링크·강조 문법이 그대로 남으면 화면에 기호가 노출된다.
      expect(text).not.toMatch(/\[.+\]\(.+\)/);
      expect(text).not.toMatch(/\*\*/);
    }
  });
});

describe("문서 구성", () => {
  it("이용약관은 제1조부터 제20조까지 번호가 이어진다", () => {
    const numbers = TERMS_OF_SERVICE.sections.map((section) => {
      const matched = /^제(\d+)조 /.exec(section.heading);
      expect(matched).not.toBeNull();
      return Number((matched as RegExpExecArray)[1]);
    });

    expect(numbers).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
  });

  it("개인정보처리방침은 1.부터 15.까지 번호가 이어진다", () => {
    const numbers = PRIVACY_POLICY.sections.map((section) => {
      const matched = /^(\d+)\. /.exec(section.heading);
      expect(matched).not.toBeNull();
      return Number((matched as RegExpExecArray)[1]);
    });

    expect(numbers).toEqual(Array.from({ length: 15 }, (_, index) => index + 1));
  });

  it("도입 문단은 개인정보처리방침에만 있다", () => {
    expect(PRIVACY_POLICY.intro).toBeDefined();
    expect(TERMS_OF_SERVICE.intro).toBeUndefined();
  });
});

describe("effectiveDateLabel", () => {
  it("시행일 문구를 한 곳에서 만든다", () => {
    expect(effectiveDateLabel(TERMS_OF_SERVICE)).toBe(`시행일: ${TERMS_OF_SERVICE.effectiveDate}`);
    expect(effectiveDateLabel(PRIVACY_POLICY)).toBe(`시행일: ${PRIVACY_POLICY.effectiveDate}`);
  });
});

describe("reviseLegalDocument", () => {
  it("바뀌기 전 글자가 조항에 없으면 throw한다", () => {
    expect(() =>
      reviseLegalDocument(TERMS_OF_SERVICE, "2026년 12월 24일", [
        { section: "제12조 (보상형 광고)", before: "약관에 없는 문장입니다.", after: "새 문장" },
      ]),
    ).toThrow(/제12조 \(보상형 광고\)/);
  });

  it("블록을 더할 문단이 조항에 없으면 throw한다", () => {
    expect(() =>
      reviseLegalDocument(PRIVACY_POLICY, "2026년 12월 18일", [
        {
          section: "15. 방침의 변경",
          before: "방침에 없는 문단입니다.",
          insertBlocks: [{ kind: "paragraph", text: "새 문단" }],
        },
      ]),
    ).toThrow(/15\. 방침의 변경/);
  });

  it("블록을 더할 자리가 문단이 아니면 throw한다", () => {
    expect(() =>
      reviseLegalDocument(PRIVACY_POLICY, "2026년 12월 18일", [
        {
          section: "3. 수집한 정보의 이용 목적",
          before: "보상형 광고 제공과 광고 시청에 따른 포인트 지급",
          insertBlocks: [{ kind: "paragraph", text: "새 문단" }],
        },
      ]),
    ).toThrow(/3\. 수집한 정보의 이용 목적/);
  });
});

const COOKIE_FIELDS = {
  kind: "fields",
  rows: [
    {
      label: "기기 식별 쿠키(__Host-device_id)",
      value:
        "위 기기 식별자를 담습니다. 접속할 때마다 다시 저장되며 마지막 접속부터 최대 400일 동안 보관됩니다.",
    },
    {
      label: "로그인 유지 쿠키(__Host-refresh_token)",
      value:
        "접속 상태를 이어 주는 인증 정보를 담습니다. 마지막으로 갱신한 때부터 최대 30일 동안 보관됩니다.",
    },
  ],
};

function sectionOf(document: LegalDocument, prefix: string) {
  const section = document.sections.find((candidate) => candidate.heading.startsWith(prefix));
  if (!section) throw new Error(`${prefix} 조항이 없다`);
  return section;
}

function sectionTexts(document: LegalDocument, prefix: string): string[] {
  // documentTexts는 도입 문단을 맨 앞에 두므로 조항만 비교하려면 첫 칸을 뺀다.
  return documentTexts({ ...document, sections: [sectionOf(document, prefix)] }).slice(1);
}

describe("2026년 12월 18일 개인정보처리방침", () => {
  const document = PRIVACY_POLICY_20261218;

  it("시행일이 12월 18일이다", () => {
    expect(document.effectiveDate).toBe("2026년 12월 18일");
  });

  it("1번 항목의 기기 식별자가 웹 브라우저도 다룬다", () => {
    const fields = sectionOf(document, "1. ").blocks.find((block) => block.kind === "fields");
    const row =
      fields?.kind === "fields" ? fields.rows.find((r) => r.label === "기기 식별자") : undefined;
    expect(row?.value).toContain("웹 브라우저에서 처음 이용할 때");
  });

  it("소셜 로그인 문단 바로 뒤에 쿠키 안내 문단, 쿠키 표, 거부 방법 문단이 온다", () => {
    const blocks = sectionOf(document, "1. ").blocks;
    const index = blocks.findIndex(
      (block) =>
        block.kind === "paragraph" &&
        block.text.startsWith("소셜 로그인은 이용자가 원할 때만 하며"),
    );
    expect(index).toBeGreaterThan(-1);
    expect(blocks[index + 1]).toMatchObject({
      kind: "paragraph",
      text: expect.stringMatching(/^웹 브라우저에서 서비스를 이용하면, /),
    });
    expect(blocks[index + 2]).toEqual(COOKIE_FIELDS);
    expect(blocks[index + 3]).toMatchObject({
      kind: "paragraph",
      text: expect.stringMatching(
        /^이용자는 브라우저 설정에서 이 쿠키를 거부하거나 삭제할 수 있습니다\./,
      ),
    });
  });

  it("4번, 5번 삭제 요청, 10번 항목이 브라우저에서 데이터를 지우는 방법을 다룬다", () => {
    expect(sectionTexts(document, "4. ")[1]).toContain(
      "웹 브라우저에서 로그인하지 않고 이용한 이용자가 설정에서 데이터를 삭제하거나, ",
    );
    expect(
      sectionTexts(document, "5. ").find((text) => text.startsWith("이용자의 삭제 요청: ")),
    ).toContain("웹 브라우저에서 로그인하지 않고 이용한 이용자가 설정에서 데이터를 삭제하거나, ");

    const clause10 = sectionTexts(document, "10. ");
    const browser = clause10.findIndex((text) =>
      text.startsWith(
        "웹 브라우저에서 로그인하지 않고 이용한 경우에는 웹 서비스의 설정에서 데이터 삭제를 눌러, ",
      ),
    );
    expect(browser).toBeGreaterThan(-1);
    expect(clause10[browser + 1]).toMatch(/^로그인하지 않고 쓴 경우나 앱을 쓸 수 없는 경우에는/);
  });

  it("15번 항목이 11월 23일 판을 이전 방침으로 잇는다", () => {
    expect(sectionTexts(document, "15. ").join("")).toContain(
      "https://focusmakers.app/privacy/2026-11-23",
    );
  });
});

describe("2026년 12월 24일 개인정보처리방침은 12월 18일 판 위에 쌓인다", () => {
  it("쿠키 표가 그대로 남는다", () => {
    expect(sectionOf(PRIVACY_POLICY_20261224, "1. ").blocks).toContainEqual(COOKIE_FIELDS);
  });

  it("15번 항목이 12월 18일 판을 이전 방침으로 잇는다", () => {
    const text = sectionTexts(PRIVACY_POLICY_20261224, "15. ").join("");
    expect(text).toContain("https://focusmakers.app/privacy/2026-12-18");
    expect(text).not.toContain("https://focusmakers.app/privacy/2026-11-23");
  });
});

describe("2026년 12월 24일 판", () => {
  const REVISIONS: [string, LegalDocument, readonly LegalEdit[]][] = [
    ["이용약관", TERMS_OF_SERVICE_20261224, TERMS_OF_SERVICE_20261224_EDITS],
    ["개인정보처리방침", PRIVACY_POLICY_20261224, PRIVACY_POLICY_20261224_EDITS],
    ["12월 18일 개인정보처리방침", PRIVACY_POLICY_20261218, PRIVACY_POLICY_20261218_EDITS],
  ];

  it("약관 제12조 제목이 광고로 바뀐다", () => {
    expect(TERMS_OF_SERVICE_20261224.sections[11].heading).toBe("제12조 (광고)");
  });

  it("약관과 방침 어디에도 배너 광고를 게재하지 않는다는 옛 문장이 남지 않는다", () => {
    for (const document of [TERMS_OF_SERVICE_20261224, PRIVACY_POLICY_20261224]) {
      for (const text of documentTexts(document)) {
        expect(text).not.toContain("배너 광고나 화면을 가리는 전면 광고는 게재하지");
      }
    }
  });

  it.each(REVISIONS)("%s에 바뀐 글자가 모두 들어 있다", (_name, document, edits) => {
    const texts = documentTexts(document);
    for (const edit of edits) {
      const added =
        "insertBlocks" in edit
          ? documentTexts({
              title: "",
              effectiveDate: "",
              sections: [{ heading: "", blocks: edit.insertBlocks }],
            }).filter((text) => text.length > 0)
          : [edit.after];
      for (const text of added) {
        expect(texts).toContain(text);
      }
    }
  });
});

describe("2026년 11월 23일 판", () => {
  it("약관 제12조 첫 문단이 개정 전 글자 그대로다", () => {
    const section = TERMS_OF_SERVICE.sections[11];
    expect(section.heading).toBe("제12조 (보상형 광고)");
    expect(section.blocks[0]).toEqual({
      kind: "paragraph",
      text: "서비스는 회원이 포인트를 받으려고 직접 광고 보기를 선택한 경우에만 광고를 보여 줍니다. 배너 광고나 화면을 가리는 전면 광고는 게재하지 않으며, 공부를 측정하는 화면에는 광고를 표시하지 않습니다.",
    });
  });
});

describe("selectLegalEdition", () => {
  const at = (iso: string) => new Date(iso);

  it("이용약관은 한국 시간 12월 24일 0시에 11월 23일 판에서 12월 24일 판으로 바뀐다", () => {
    expect(selectLegalEdition("terms", at("2026-12-18T00:00:00+09:00"))).toEqual({
      document: TERMS_OF_SERVICE,
      upcoming: TERMS_OF_SERVICE_20261224,
    });
    expect(selectLegalEdition("terms", at("2026-12-23T23:59:59.999+09:00")).document).toBe(
      TERMS_OF_SERVICE,
    );
    expect(selectLegalEdition("terms", at("2026-12-24T00:00:00+09:00"))).toEqual({
      document: TERMS_OF_SERVICE_20261224,
      upcoming: null,
    });
  });

  it("개인정보처리방침은 한국 시간 12월 18일 0시와 12월 24일 0시에 판이 바뀐다", () => {
    const before = selectLegalEdition("privacy", at("2026-12-17T23:59:59+09:00"));
    expect(before.document).toBe(PRIVACY_POLICY);
    expect(before.upcoming).toBe(PRIVACY_POLICY_20261218);

    const middle = selectLegalEdition("privacy", at("2026-12-18T00:00:00+09:00"));
    expect(middle.document).toBe(PRIVACY_POLICY_20261218);
    expect(middle.upcoming).toBe(PRIVACY_POLICY_20261224);

    const after = selectLegalEdition("privacy", at("2026-12-24T00:00:00+09:00"));
    expect(after.document).toBe(PRIVACY_POLICY_20261224);
    expect(after.upcoming).toBeNull();
  });
});
