import type { Account, Category } from "../../../domain/schema";

export type ConfidenceTier = "high" | "medium" | "low";

export function normalizeVi(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("vi")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ");
}

const SPECIFIC_ALIASES: Record<string, string[]> = {
  vietcombank: ["vcb", "vietcombank"],
  techcombank: ["tcb", "techcombank"],
  mbbank: ["mb", "mbbank", "mb bank"],
  vietinbank: ["vtb", "vietinbank"],
  bidv: ["bidv"],
  acb: ["acb"],
  tpbank: ["tpb", "tpbank", "tp bank"],
  vpbank: ["vpb", "vpbank", "vp bank"],
  sacombank: ["stb", "sacombank"],
  agribank: ["agribank"],
  vib: ["vib"],
  momo: ["momo", "vi momo"],
  zalopay: ["zalopay", "zalo pay"],
  shopeepay: ["shopeepay", "shopee pay"],
  vnpay: ["vnpay", "vn pay"],
  cash: ["tien mat", "cash", "vi tien mat"],
};

export function matchAccount(
  accounts: Account[],
  suggested: string | null | undefined,
): Account | undefined {
  if (!suggested?.trim()) return undefined;
  const active = accounts.filter((a) => !a.archived);
  if (!active.length) return undefined;

  const exactLower = suggested.trim().toLocaleLowerCase("vi");
  const exact = active.find(
    (a) => a.name.trim().toLocaleLowerCase("vi") === exactLower,
  );
  if (exact) return exact;

  const target = normalizeVi(suggested);
  const foldExact = active.find((a) => normalizeVi(a.name) === target);
  if (foldExact) return foldExact;

  const contains = active.find((a) => {
    const name = normalizeVi(a.name);
    return name.includes(target) || target.includes(name);
  });
  if (contains) return contains;

  for (const aliases of Object.values(SPECIFIC_ALIASES)) {
    if (aliases.some((alias) => target.includes(alias))) {
      const aliased = active.find((a) => {
        const name = normalizeVi(a.name);
        return aliases.some((alias) => name.includes(alias));
      });
      if (aliased) return aliased;
    }
  }
  return undefined;
}

export function matchCategory(
  categories: Category[],
  type: "expense" | "income",
  suggested: string | null | undefined,
): Category | undefined {
  if (!suggested?.trim()) return undefined;
  const pool = categories.filter((c) => !c.archived && c.type === type);
  if (!pool.length) return undefined;

  const exactLower = suggested.trim().toLocaleLowerCase("vi");
  const exact = pool.find(
    (c) => c.name.trim().toLocaleLowerCase("vi") === exactLower,
  );
  if (exact) return exact;

  const target = normalizeVi(suggested);
  const foldExact = pool.find((c) => normalizeVi(c.name) === target);
  if (foldExact) return foldExact;

  return pool.find((c) => {
    const name = normalizeVi(c.name);
    return name.includes(target) || target.includes(name);
  });
}

export function getConfidenceTier(confidence: number): {
  tier: ConfidenceTier;
  percent: number;
  label: string;
} {
  const percent = Math.round(Math.min(1, Math.max(0, confidence)) * 100);
  if (percent >= 85) {
    return { tier: "high", percent, label: "Độ tin cậy cao" };
  }
  if (percent >= 60) {
    return { tier: "medium", percent, label: "Nên kiểm tra lại" };
  }
  return { tier: "low", percent, label: "Cần kiểm tra kỹ" };
}
