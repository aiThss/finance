import { useTransactionsForRange, useBudgets } from "../../db/queries";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  Camera,
  Check,
  ClipboardPaste,
  Clock,
  FileText,
  ImagePlus,
  Maximize2,
  RotateCcw,
  RotateCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { format, subMonths, addMonths, startOfMonth } from "date-fns";
import { useApp } from "../../app/context";
import {
  PageTitle,
  ErrorText,
  message,
  Money,
} from "../../components/ui/Common";
import {
  GlassActionButton,
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassTabs,
} from "@/components/liquid-glass";
import { requestAI } from "./api/client";
import type { AiDraft } from "./schemas/draft";
import {
  now,
  settingsRepository,
  transactionRepository,
  uid,
} from "../../db/repositories";
import {
  breakdown,
  budgetStatus,
  monthKey,
  reportService,
} from "../../domain/money";
import {
  formatFileSize,
  prepareReceiptImage,
  type PreparedReceiptImage,
} from "./ocr/image-prep";
import {
  getConfidenceTier,
  matchAccount,
  matchCategory,
} from "./ocr/match";

const ENTRY_EXAMPLES = [
  "Trưa nay ăn phở 55k trả MoMo",
  "Đổ xăng 100k tiền mặt",
  "Nhận thưởng 2tr vào ngân hàng",
];

const INSIGHT_EXAMPLES = [
  "Tháng này tôi tiêu nhiều nhất vào đâu?",
  "So sánh chi tiêu tháng này với tháng trước",
  "Ngân sách nào sắp chạm hạn mức?",
];

const SCAN_PHASES = [
  "Đang đọc chữ trên hóa đơn…",
  "Đang tách số tiền & cửa hàng…",
  "Đang khớp danh mục & ví của bạn…",
];

export default function AI() {
  const { data: baseData, openTransaction, notify } = useApp();
  const [mode, setMode] = useState<"entry" | "insights">("entry");
  const transactions = useTransactionsForRange(
    startOfMonth(subMonths(new Date(), 1)).toISOString(),
    startOfMonth(addMonths(new Date(), 1)).toISOString(),
    mode === "insights",
  );
  const budgets = useBudgets(mode === "insights");
  const data = {
    ...baseData,
    transactions: transactions ?? [],
    budgets: budgets ?? [],
  };

  const [text, setText] = useState("");
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [prepared, setPrepared] = useState<PreparedReceiptImage | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savingQuick, setSavingQuick] = useState(false);
  const [scanPhaseIdx, setScanPhaseIdx] = useState(0);
  const [answer, setAnswer] = useState("");
  const [draft, setDraft] = useState<AiDraft | null>(null);
  const [consent, setConsent] = useState(data.settings.aiConsent);
  const [actionResetKey, setActionResetKey] = useState(0);

  const controller = useRef<AbortController | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const lightboxRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (!busy || !prepared) {
      setScanPhaseIdx(0);
      return;
    }
    const id = window.setInterval(() => {
      setScanPhaseIdx((idx) => (idx + 1) % SCAN_PHASES.length);
    }, 1800);
    return () => window.clearInterval(id);
  }, [busy, prepared]);

  const loadFile = useCallback(async (file: File | null, rotation = 0) => {
    if (!file) {
      setSourceFile(null);
      setPrepared(null);
      return;
    }
    setPreparing(true);
    setError("");
    setDraft(null);
    try {
      const next = await prepareReceiptImage(file, rotation);
      setSourceFile(file);
      setPrepared(next);
      setActionResetKey((k) => k + 1);
    } catch (e) {
      setError(message(e));
    } finally {
      setPreparing(false);
    }
  }, []);

  // Support instant Ctrl+V / Cmd+V paste of bank transfer or receipt screenshots
  useEffect(() => {
    if (mode !== "entry" || !data.settings.aiEnabled) return;
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void loadFile(file, 0);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [mode, data.settings.aiEnabled, loadFile]);

  const handlePasteButton = async () => {
    setError("");
    if (!navigator.clipboard?.read) {
      setError("Nhấn Ctrl+V (hoặc dán ảnh trực tiếp) để nạp ảnh hóa đơn.");
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = imageType.split("/")[1] || "png";
          const file = new File([blob], `anh-dan.${ext}`, { type: imageType });
          await loadFile(file, 0);
          return;
        }
      }
      setError("Bộ nhớ tạm chưa có ảnh hóa đơn hoặc ảnh chuyển khoản.");
    } catch {
      setError(
        "Không đọc được ảnh từ bộ nhớ tạm. Bạn có thể bấm Ctrl+V hoặc chọn ảnh.",
      );
    }
  };

  const handleRotate = () => {
    if (!sourceFile || !prepared || preparing || busy) return;
    const nextRot = (prepared.rotation + 90) % 360;
    void loadFile(sourceFile, nextRot);
  };

  const clearReceipt = () => {
    setSourceFile(null);
    setPrepared(null);
    setDraft(null);
    setError("");
    setActionResetKey((k) => k + 1);
    if (galleryInputRef.current) galleryInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragActive(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void loadFile(file, 0);
  };

  const month = monthKey(new Date());
  const current = reportService.getMonthlySummary(data.transactions, month);
  const previous = reportService.getMonthlySummary(
    data.transactions,
    monthKey(subMonths(new Date(), 1)),
  );
  const compact = {
    month,
    current,
    previous,
    categories: breakdown(
      data.transactions.filter((t) => monthKey(t.occurredAt) === month),
      "categoryId",
    ).map((c) => ({
      name: data.categories.find((x) => x.id === c.key)?.name ?? "Khác",
      amount: c.amount,
    })),
    budgets: data.budgets
      .filter((b) => b.enabled && b.startMonth <= month)
      .map((b) => {
        const s = budgetStatus(b, data.transactions, month);
        return { name: b.name, spent: s.spent, remaining: s.remaining };
      }),
  };

  const matchedAccount = useMemo(
    () =>
      draft
        ? matchAccount(data.accounts, draft.suggestedAccount)
        : undefined,
    [draft, data.accounts],
  );

  const matchedCategory = useMemo(
    () =>
      draft
        ? matchCategory(data.categories, draft.type, draft.suggestedCategory)
        : undefined,
    [draft, data.categories],
  );

  const fallbackAccount = useMemo(() => {
    const active = data.accounts.filter((a) => !a.archived);
    return (
      matchedAccount ??
      active.find((a) => a.id === data.settings.lastAccountId) ??
      active[0]
    );
  }, [data.accounts, data.settings.lastAccountId, matchedAccount]);

  const confidenceInfo = useMemo(
    () => (draft ? getConfidenceTier(draft.confidence) : null),
    [draft],
  );

  const formattedDraftDate = useMemo(() => {
    if (!draft?.occurredAt) return "";
    const parsed = new Date(draft.occurredAt);
    if (Number.isNaN(parsed.getTime())) return draft.occurredAt;
    return format(parsed, "HH:mm · dd/MM/yyyy");
  }, [draft]);

  async function send() {
    setError("");
    setBusy(true);
    setDraft(null);
    setAnswer("");
    controller.current = new AbortController();
    try {
      if (!consent)
        throw new Error("Vui lòng đọc và đồng ý trước khi gửi dữ liệu.");
      if (!data.settings.aiConsent)
        await settingsRepository.save({ ...data.settings, aiConsent: true });
      const context = {
        now: new Date().toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        accounts: data.accounts
          .filter((a) => !a.archived)
          .map((a) => a.name)
          .slice(0, 100),
        categories: data.categories
          .filter((c) => !c.archived)
          .map((c) => c.name)
          .slice(0, 100),
      };
      let result;
      if (mode === "insights") {
        result = await requestAI(
          "insights",
          { question: text, summary: compact },
          controller.current.signal,
        );
      } else if (prepared) {
        const hint = text.trim();
        result = await requestAI(
          "receipt",
          {
            image: prepared.base64,
            mimeType: prepared.mimeType,
            ...(hint ? { hint } : {}),
            context,
          },
          controller.current.signal,
        );
      } else {
        result = await requestAI(
          "parse-transaction",
          { text, context },
          controller.current.signal,
        );
      }
      if (typeof result === "string") setAnswer(result);
      else setDraft(result);
    } catch (e) {
      setError(message(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function quickSaveDraft() {
    if (!draft || !fallbackAccount || savingQuick) return;
    setSavingQuick(true);
    setError("");
    try {
      const id = uid();
      const timestamp = now();
      await transactionRepository.create({
        id,
        createdAt: timestamp,
        updatedAt: timestamp,
        type: draft.type,
        amountMinor: draft.amountMinor,
        title: draft.title.trim(),
        merchant: draft.merchant?.trim() || undefined,
        note: draft.note?.trim() || undefined,
        occurredAt: draft.occurredAt,
        accountId: fallbackAccount.id,
        categoryId: matchedCategory?.id,
      });
      notify(
        `Đã lưu "${draft.title}" vào ${fallbackAccount.name}`,
        () => {
          void transactionRepository
            .softDelete(id)
            .catch((e) => notify(message(e)));
        },
        "Hoàn tác",
      );
      setText("");
      clearReceipt();
    } catch (e) {
      setError(message(e));
    } finally {
      setSavingQuick(false);
    }
  }

  const canSubmit =
    !busy &&
    !preparing &&
    consent &&
    (mode === "insights"
      ? Boolean(transactions && budgets && text.trim())
      : Boolean(text.trim() || prepared));

  const primaryLabel =
    mode === "insights"
      ? "Gửi phân tích"
      : prepared
        ? "Quét hóa đơn OCR"
        : "Gửi để tạo bản nháp";

  return (
    <div className="ocr-page">
      <PageTitle
        title="Quét OCR & Trợ lý AI"
        description="Chụp hóa đơn, dán ảnh chuyển khoản hoặc nhập tự nhiên. Bạn luôn kiểm duyệt trước khi lưu."
      />

      <section className="ocr-hero-shell" aria-label="Chế độ trợ lý AI">
        <div className="ocr-hero-head">
          <div className="ocr-hero-copy">
            <span className="ocr-hero-eyebrow">
              <Sparkles size={14} aria-hidden="true" />
              Heo Nhỏ · OCR thông minh
            </span>
            <h2 className="ocr-hero-title">
              Quét hóa đơn nhanh.
              <br />
              Ghi chép gọn hơn.
            </h2>
            <p className="ocr-hero-subtitle">
              Hỗ trợ hóa đơn giấy, biên lai ngân hàng, MoMo, ZaloPay hoặc nhập
              tự nhiên bằng tiếng Việt.
            </p>
          </div>
          <div className="ocr-hero-icon" aria-hidden="true">
            <ScanLine size={24} strokeWidth={1.9} />
          </div>
        </div>

        {data.settings.aiEnabled && (
          <div className="ocr-tabs-wrap">
            <GlassTabs<"entry" | "insights">
              aria-label="Chọn chế độ AI"
              size="md"
              value={mode}
              onValueChange={(nextMode) => {
                setMode(nextMode);
                setDraft(null);
                setAnswer("");
                setError("");
                setActionResetKey((k) => k + 1);
              }}
              options={[
                { value: "entry", label: "Quét OCR & Nhập" },
                { value: "insights", label: "Hiểu chi tiêu" },
              ]}
            />
          </div>
        )}
      </section>

      {!data.settings.aiEnabled ? (
        <div className="notice">
          <ShieldCheck />
          <p>
            AI đang tắt. <Link to="/settings">Bật trong Cài đặt</Link> khi bạn
            muốn dùng.
          </p>
        </div>
      ) : (
        <>
          {mode === "entry" && (
            <section
              className={`ocr-scanner-card ${dragActive ? "drag-active" : ""}`}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              aria-label="Khu vực quét ảnh hóa đơn OCR"
            >
              <div className="ocr-card-header">
                <span className="ocr-card-label">
                  <ScanLine size={18} aria-hidden="true" />
                  Quét ảnh hóa đơn / chuyển khoản
                </span>
                <span className="ocr-card-hint-tag">Tự nén ảnh tới 15 MB</span>
              </div>

              <input
                ref={galleryInputRef}
                className="ocr-hidden-input"
                type="file"
                aria-label="Chọn ảnh hóa đơn từ thiết bị"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  if (f) void loadFile(f, 0);
                }}
              />
              <input
                ref={cameraInputRef}
                className="ocr-hidden-input"
                type="file"
                aria-label="Chụp ảnh hóa đơn bằng máy ảnh"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  if (f) void loadFile(f, 0);
                }}
              />

              {!prepared ? (
                <div className="ocr-dropzone">
                  <div className="ocr-dropzone-glyph" aria-hidden="true">
                    <ImagePlus size={22} strokeWidth={1.85} />
                  </div>
                  <p className="ocr-dropzone-title">
                    {preparing
                      ? "Đang tối ưu độ nét ảnh hóa đơn…"
                      : dragActive
                        ? "Thả ảnh hóa đơn vào đây"
                        : "Chụp, chọn hoặc dán ảnh (Ctrl+V)"}
                  </p>
                  <p className="ocr-dropzone-sub">
                    Ảnh độ phân giải cao tự động được căn chỉnh và nén gọn để
                    nhận diện số tiền, cửa hàng và thời gian nhanh nhất.
                  </p>

                  <div className="ocr-action-row">
                    <GlassButton
                      size="md"
                      material="tinted"
                      pull={false}
                      disabled={preparing || busy}
                      icon={<Camera />}
                      iconPosition="start"
                      className="bg-[#047857] text-white dark:bg-[#10b981] dark:text-[#04140e]"
                      onClick={() => cameraInputRef.current?.click()}
                    >
                      Chụp ảnh
                    </GlassButton>
                    <GlassButton
                      size="md"
                      material="clear"
                      pull={false}
                      disabled={preparing || busy}
                      icon={<ImagePlus />}
                      iconPosition="start"
                      onClick={() => galleryInputRef.current?.click()}
                    >
                      Chọn ảnh
                    </GlassButton>
                    <GlassButton
                      size="md"
                      material="clear"
                      pull={false}
                      disabled={preparing || busy}
                      icon={<ClipboardPaste />}
                      iconPosition="start"
                      onClick={() => void handlePasteButton()}
                    >
                      Dán ảnh
                    </GlassButton>
                  </div>

                  <div className="ocr-supported-pills" aria-hidden="true">
                    <span>Hóa đơn siêu thị / quán ăn</span>
                    <span>Chuyển khoản ngân hàng</span>
                    <span>MoMo · ZaloPay · Grab</span>
                  </div>
                </div>
              ) : (
                <div className="ocr-preview-shell">
                  <div
                    className={`ocr-preview-stage ${busy ? "scanning" : ""}`}
                  >
                    <img
                      className="ocr-preview-img"
                      src={prepared.dataUrl}
                      alt="Ảnh hóa đơn đã chọn, chưa gửi"
                    />
                    {busy && (
                      <div className="ocr-scan-overlay" aria-live="polite">
                        <div className="ocr-scan-beam" />
                        <span className="ocr-reticle tl" />
                        <span className="ocr-reticle tr" />
                        <span className="ocr-reticle bl" />
                        <span className="ocr-reticle br" />
                        <div className="ocr-scan-status-pill">
                          <span className="ocr-scan-dot" />
                          <span>{SCAN_PHASES[scanPhaseIdx]}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="ocr-preview-bar">
                    <div className="ocr-file-meta">
                      <span className="ocr-file-name" title={prepared.name}>
                        {prepared.name}
                      </span>
                      <span className="ocr-file-stats">
                        {prepared.width > 0
                          ? `${prepared.width}×${prepared.height} · `
                          : ""}
                        {formatFileSize(prepared.processedBytes)}
                        {prepared.processedBytes < prepared.originalBytes
                          ? ` (tối ưu từ ${formatFileSize(prepared.originalBytes)})`
                          : ""}
                      </span>
                    </div>

                    <GlassButtonGroup
                      aria-label="Công cụ ảnh hóa đơn"
                      size="md"
                      disabled={busy || preparing}
                    >
                      <GlassButtonGroupItem
                        aria-label="Xoay ảnh 90 độ"
                        onClick={handleRotate}
                      >
                        <RotateCw />
                      </GlassButtonGroupItem>
                      <GlassButtonGroupItem
                        aria-label="Xem ảnh phóng to"
                        onClick={() => lightboxRef.current?.showModal()}
                      >
                        <Maximize2 />
                      </GlassButtonGroupItem>
                      <GlassButtonGroupItem
                        aria-label="Chọn ảnh khác"
                        onClick={() => galleryInputRef.current?.click()}
                      >
                        <ImagePlus />
                      </GlassButtonGroupItem>
                      <GlassButtonGroupSeparator />
                      <GlassButtonGroupItem
                        aria-label="Bỏ ảnh"
                        onClick={clearReceipt}
                      >
                        <Trash2 />
                      </GlassButtonGroupItem>
                    </GlassButtonGroup>
                  </div>

                  <p className="ocr-privacy-note">
                    <ShieldCheck size={14} aria-hidden="true" />
                    Ảnh chỉ được gửi khi bạn bấm nút quét bên dưới và không lưu
                    trên máy chủ.
                  </p>
                </div>
              )}
            </section>
          )}

          <section className="ocr-input-card">
            <label className="ocr-input-label">
              <span>
                {mode === "insights"
                  ? "Bạn muốn hiểu điều gì?"
                  : prepared
                    ? "Ghi chú thêm cho hóa đơn (không bắt buộc)"
                    : "Hoặc nhập tự nhiên khoản thu chi"}
              </span>
              <textarea
                className="ocr-textarea"
                rows={mode === "entry" && prepared ? 2 : 3}
                maxLength={mode === "entry" ? (prepared ? 500 : 2000) : 1000}
                value={text}
                placeholder={
                  mode === "insights"
                    ? "Tháng này tôi tiêu nhiều nhất vào đâu?"
                    : prepared
                      ? "Ví dụ: chia đôi với bạn, trả bằng thẻ tín dụng, chi tiếp khách…"
                      : "Trưa nay ăn phở 55k trả MoMo"
                }
                onChange={(e) => {
                  setText(e.target.value);
                  if (draft || error) setActionResetKey((k) => k + 1);
                }}
              />
            </label>

            {!(mode === "entry" && prepared) && (
              <div className="ocr-quick-chips" aria-label="Gợi ý nhập nhanh">
                {(mode === "entry" ? ENTRY_EXAMPLES : INSIGHT_EXAMPLES).map(
                  (sample) => (
                    <button
                      key={sample}
                      type="button"
                      className="ocr-chip-btn"
                      onClick={() => {
                        setText(sample);
                        setActionResetKey((k) => k + 1);
                      }}
                    >
                      {sample}
                    </button>
                  ),
                )}
              </div>
            )}
          </section>

          {mode === "insights" && (
            <details className="ocr-input-card">
              <summary>Số liệu sẽ gửi cho AI</summary>
              <p className="muted">
                Tháng {month}: thu <Money value={current.income} />, chi{" "}
                <Money value={current.expense} />. Kèm tổng tháng trước, chi
                tiêu từng danh mục và ngân sách còn lại. Không gửi lịch sử giao
                dịch, UUID hay số tài khoản.
              </p>
            </details>
          )}

          {!data.settings.aiConsent && (
            <label className="consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                Tôi đồng ý gửi nội dung/ảnh và danh mục liên quan đến Gemini để
                xử lý. Dữ liệu chỉ dùng để phân tích và không lưu trữ trên máy
                chủ.
              </span>
            </label>
          )}

          <ErrorText error={error} />

          {/* Single signature GlassActionButton — NEVER pass sweep (no full-screen wave burst) */}
          <div className="ocr-submit-bar">
            <GlassActionButton
              material="tinted"
              size="lg"
              disabled={!canSubmit}
              className="bg-[#047857] text-white dark:bg-[#10b981] dark:text-[#04140e] min-w-[228px]"
              pendingLabel={prepared ? "Đang quét OCR…" : "Đang xử lý…"}
              successLabel={prepared ? "Đã quét xong" : "Đã tạo bản nháp"}
              errorLabel="Thử lại"
              resetAfter={2200}
              resetKey={actionResetKey}
              onAction={send}
            >
              {primaryLabel}
            </GlassActionButton>

            {busy && (
              <GlassButton
                size="lg"
                material="clear"
                pull={false}
                icon={<X />}
                iconPosition="start"
                onClick={() => {
                  controller.current?.abort();
                  setActionResetKey((k) => k + 1);
                }}
              >
                Hủy yêu cầu
              </GlassButton>
            )}
          </div>

          {draft && confidenceInfo && (
            <section
              className="ocr-result-card"
              aria-label="Kết quả nhận diện OCR"
            >
              <div className="ocr-result-top">
                <div className="ocr-result-badges">
                  <span className="status-chip">Bản nháp · chưa lưu</span>
                  <span className={`ocr-type-pill ${draft.type}`}>
                    {draft.type === "income" ? "Thu nhập" : "Chi tiêu"}
                  </span>
                </div>
                <span className={`ocr-confidence-pill ${confidenceInfo.tier}`}>
                  <span className="ocr-confidence-dot" aria-hidden="true" />
                  Độ tin cậy {confidenceInfo.percent}% · {confidenceInfo.label}
                </span>
              </div>

              <div className="ocr-result-main">
                <h2 className="ocr-result-title">{draft.title}</h2>
                <div
                  className={`ocr-result-amount ${draft.type === "income" ? "income" : "expense"}`}
                >
                  <Money value={draft.amountMinor} />
                </div>
              </div>

              <div className="ocr-detail-grid">
                {draft.merchant && (
                  <div className="ocr-detail-cell">
                    <span className="ocr-detail-key">
                      <Store size={13} aria-hidden="true" />
                      Cửa hàng / Đối tác
                    </span>
                    <span className="ocr-detail-val">{draft.merchant}</span>
                  </div>
                )}

                <div className="ocr-detail-cell">
                  <span className="ocr-detail-key">
                    <Wallet size={13} aria-hidden="true" />
                    Tài khoản
                  </span>
                  <span className="ocr-detail-val">
                    {matchedAccount?.name ??
                      draft.suggestedAccount ??
                      fallbackAccount?.name ??
                      "Chưa rõ tài khoản"}
                  </span>
                </div>

                <div className="ocr-detail-cell">
                  <span className="ocr-detail-key">
                    <Tag size={13} aria-hidden="true" />
                    Danh mục
                  </span>
                  <span className="ocr-detail-val">
                    {matchedCategory && (
                      <span
                        className="ocr-cat-dot"
                        style={{ backgroundColor: matchedCategory.color }}
                        aria-hidden="true"
                      />
                    )}
                    {matchedCategory?.name ??
                      draft.suggestedCategory ??
                      "Chưa rõ danh mục"}
                  </span>
                </div>

                {formattedDraftDate && (
                  <div className="ocr-detail-cell">
                    <span className="ocr-detail-key">
                      <Clock size={13} aria-hidden="true" />
                      Thời gian
                    </span>
                    <span className="ocr-detail-val">{formattedDraftDate}</span>
                  </div>
                )}

                {draft.note && (
                  <div className="ocr-detail-cell full">
                    <span className="ocr-detail-key">
                      <FileText size={13} aria-hidden="true" />
                      Chi tiết trích xuất
                    </span>
                    <span className="ocr-detail-val">{draft.note}</span>
                  </div>
                )}
              </div>

              <div className="ocr-result-actions">
                <GlassButton
                  size="lg"
                  material="tinted"
                  pull={false}
                  className="bg-[#047857] text-white dark:bg-[#10b981] dark:text-[#04140e]"
                  onClick={() => {
                    openTransaction(
                      {
                        type: draft.type,
                        amountMinor: draft.amountMinor,
                        title: draft.title,
                        merchant: draft.merchant ?? undefined,
                        note: draft.note ?? undefined,
                        occurredAt: draft.occurredAt,
                        accountId: matchedAccount?.id,
                        categoryId: matchedCategory?.id,
                      },
                      () => {
                        setText("");
                        clearReceipt();
                      },
                    );
                  }}
                >
                  Kiểm tra & chỉnh sửa trước khi lưu
                </GlassButton>

                {fallbackAccount && (
                  <GlassButton
                    size="lg"
                    material="clear"
                    pull={false}
                    disabled={savingQuick}
                    icon={<Check />}
                    iconPosition="start"
                    onClick={() => void quickSaveDraft()}
                  >
                    {savingQuick ? "Đang lưu…" : "Lưu ngay"}
                  </GlassButton>
                )}

                <GlassButton
                  size="lg"
                  material="clear"
                  pull={false}
                  aria-label="Quét hóa đơn khác"
                  title="Quét hóa đơn khác"
                  className="w-12 !px-0"
                  onClick={() => {
                    setText("");
                    clearReceipt();
                  }}
                >
                  <RotateCcw />
                </GlassButton>
              </div>
            </section>
          )}

          {answer && (
            <section className="ocr-result-card">
              <h2>Kết quả phân tích</h2>
              <p className="ai-answer">{answer}</p>
              <small>
                Gợi ý từ AI chỉ mang tính tham khảo. Hãy đối chiếu với số liệu
                thực tế.
              </small>
            </section>
          )}
        </>
      )}

      <dialog
        ref={lightboxRef}
        className="ocr-lightbox"
        aria-label="Xem ảnh hóa đơn phóng to"
        onClick={(e) => {
          if (e.target === lightboxRef.current) lightboxRef.current?.close();
        }}
      >
        {prepared && (
          <div className="ocr-lightbox-body">
            <div className="ocr-lightbox-header">
              <strong className="ocr-file-name">{prepared.name}</strong>
              <GlassButton
                size="sm"
                material="clear"
                pull={false}
                aria-label="Đóng xem ảnh"
                className="w-8 !px-0"
                onClick={() => lightboxRef.current?.close()}
              >
                <X />
              </GlassButton>
            </div>
            <div className="ocr-lightbox-scroll">
              <img src={prepared.dataUrl} alt="Ảnh hóa đơn phóng to" />
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
