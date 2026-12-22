import { describe, expect, it } from "vitest";
import type { Account, Category } from "../domain/schema";
import {
  formatFileSize,
  normalizeReceiptMime,
  prepareReceiptImage,
} from "../features/ai/ocr/image-prep";
import {
  getConfidenceTier,
  matchAccount,
  matchCategory,
  normalizeVi,
} from "../features/ai/ocr/match";
import { interactionBody, parseInteraction } from "../features/ai/api/direct";

const accounts: Account[] = [
  {
    id: "a1",
    name: "Tiền mặt",
    type: "cash",
    currency: "VND",
    openingBalanceMinor: 0,
    archived: false,
    order: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "a2",
    name: "Ví MoMo",
    type: "ewallet",
    currency: "VND",
    openingBalanceMinor: 0,
    archived: false,
    order: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "a3",
    name: "Ngân hàng VCB",
    type: "bank",
    currency: "VND",
    openingBalanceMinor: 0,
    archived: false,
    order: 2,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "a4",
    name: "Techcombank cũ",
    type: "bank",
    currency: "VND",
    openingBalanceMinor: 0,
    archived: true,
    order: 3,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

const categories: Category[] = [
  {
    id: "c1",
    name: "Ăn uống",
    type: "expense",
    icon: "utensils",
    color: "#F97316",
    archived: false,
  },
  {
    id: "c2",
    name: "Cà phê",
    type: "expense",
    icon: "coffee",
    color: "#D97706",
    archived: false,
  },
  {
    id: "c3",
    name: "Lương",
    type: "income",
    icon: "briefcase",
    color: "#10B981",
    archived: false,
  },
];

describe("OCR Vietnamese matching & helpers", () => {
  it("normalizes Vietnamese accents and đ cleanly", () => {
    expect(normalizeVi("  Đi Chợ · ĐỒ ĂN  ")).toBe("di cho · do an");
  });

  it("matches accounts by exact, accent-folded, substring, and bank alias", () => {
    expect(matchAccount(accounts, "Tiền mặt")?.id).toBe("a1");
    expect(matchAccount(accounts, "tien mat")?.id).toBe("a1");
    expect(matchAccount(accounts, "MoMo")?.id).toBe("a2");
    expect(matchAccount(accounts, "Vietcombank")?.id).toBe("a3");
    expect(matchAccount(accounts, "Techcombank cũ")).toBeUndefined();
  });

  it("matches categories respecting transaction type", () => {
    expect(matchCategory(categories, "expense", "an uong")?.id).toBe("c1");
    expect(matchCategory(categories, "expense", "Ca phe")?.id).toBe("c2");
    expect(matchCategory(categories, "income", "An uong")).toBeUndefined();
    expect(matchCategory(categories, "income", "Luong")?.id).toBe("c3");
  });

  it("classifies OCR confidence tiers accurately", () => {
    expect(getConfidenceTier(0.94)).toEqual({
      tier: "high",
      percent: 94,
      label: "Độ tin cậy cao",
    });
    expect(getConfidenceTier(0.72)).toEqual({
      tier: "medium",
      percent: 72,
      label: "Nên kiểm tra lại",
    });
    expect(getConfidenceTier(0.41)).toEqual({
      tier: "low",
      percent: 41,
      label: "Cần kiểm tra kỹ",
    });
  });

  it("formats file sizes and validates MIME/size in image prep", async () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(245 * 1024)).toBe("245 KB");
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe("2.5 MB");
    expect(normalizeReceiptMime("image/jpg")).toBe("image/jpeg");
    expect(normalizeReceiptMime("image/png")).toBe("image/png");
    expect(normalizeReceiptMime("application/pdf")).toBeNull();

    const invalidFile = new File(["hello"], "notes.txt", {
      type: "text/plain",
    });
    await expect(prepareReceiptImage(invalidFile)).rejects.toThrow(/ảnh hợp lệ/);
  });

  it("supports optional receipt hint, merchant, and note in direct OCR contract", () => {
    const body = interactionBody("receipt", {
      image: "aGVsbG8=",
      mimeType: "image/jpeg",
      hint: "Chia đôi tiền cà phê",
    });
    expect(body.input[0]).toEqual({
      type: "text",
      text: JSON.stringify({
        hint: "Chia đôi tiền cà phê",
        mimeType: "image/jpeg",
      }),
    });

    const parsed = parseInteraction("receipt", {
      status: "completed",
      steps: [
        {
          type: "model_output",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                type: "expense",
                amountMinor: 65000,
                title: "Cà phê Highlands",
                suggestedCategory: "Cà phê",
                suggestedAccount: "MoMo",
                occurredAt: "2026-12-21T09:15:00+07:00",
                confidence: 0.96,
                merchant: "Highlands Coffee",
                note: "1x Phin Sữa Đá, 1x Trà Sen Vàng",
              }),
            },
          ],
        },
      ],
    });
    expect(parsed).toMatchObject({
      amountMinor: 65000,
      merchant: "Highlands Coffee",
      note: "1x Phin Sữa Đá, 1x Trà Sen Vàng",
    });
  });
});
