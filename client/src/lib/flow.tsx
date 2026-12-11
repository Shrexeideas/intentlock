import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type {
  ApiProduct,
  CompleteOrderResponse,
  Requirements,
  TransactionInput,
  ValidateResponse,
} from "./api";

/**
 * Flow store — the in-progress buying session for one browser tab.
 *
 * Philosophy: the authorization engine on the backend is fully independent of
 * this state. The frontend only transports intent text + transaction inputs to
 * the backend and renders the verdict it receives. The PayPal order lifecycle
 * outcome is likewise backend-produced; this store only displays it.
 *
 * "lastValidation" is the dry-run authorization (Stage 2 flow);
 * "lastOrder" is the full PayPal order lifecycle outcome (Stage 4).
 * History persists for the session only and never invents a capture.
 */

export interface HistoryEntry {
  id: string;
  at: number;
  productName: string;
  intentText: string;
  finalTotal: number;
  currency: string;
  outcome: "authorized" | "blocked";
  violationCount: number;
  aiProvider: string;
  paymentMode: string;
  orderId?: number;
  orderStatus?: string;
  captureId?: string;
}

interface FlowState {
  intentText: string;
  requirements: Requirements | null;
  aiMode: { id: string; simulated: boolean } | null;
  product: ApiProduct | null;
  transaction: TransactionInput | null;
  lastValidation: ValidateResponse | null;
  lastOrder: (CompleteOrderResponse & { requirements: Requirements | null }) | null;
  history: HistoryEntry[];
}

interface FlowApi extends FlowState {
  setParsedIntent: (text: string, requirements: Requirements, ai: { id: string; simulated: boolean }) => void;
  selectProduct: (product: ApiProduct) => void;
  setTransaction: (t: TransactionInput) => void;
  recordValidation: (
    r: ValidateResponse,
    productName: string,
    extra?: Partial<HistoryEntry>
  ) => void;
  recordOrderOutcome: (o: CompleteOrderResponse) => void;
  reset: () => void;
}

const HISTORY_KEY = "intentlock.session-history";

function loadHistory(): HistoryEntry[] {
  try {
    const raw = sessionStorage.getItem(HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

const empty: FlowState = {
  intentText: "",
  requirements: null,
  aiMode: null,
  product: null,
  transaction: null,
  lastValidation: null,
  lastOrder: null,
  history: [],
};

const FlowContext = createContext<FlowApi | null>(null);

export function FlowProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FlowState>(() => ({ ...empty, history: loadHistory() }));

  const setParsedIntent = useCallback<FlowApi["setParsedIntent"]>((text, requirements, ai) => {
    setState((s) => ({ ...s, intentText: text, requirements, aiMode: ai }));
  }, []);

  const selectProduct = useCallback<FlowApi["selectProduct"]>((product) => {
    setState((s) => ({
      ...s,
      product,
      // Reset the previous transaction/validation when switching products.
      transaction: {
        productId: product.id,
        itemTotal: product.price,
        shipping: 0,
        fees: 0,
        currency: product.currency,
      },
      lastValidation: null,
      lastOrder: null,
    }));
  }, []);

  const setTransaction = useCallback<FlowApi["setTransaction"]>((t) => {
    setState((s) => ({ ...s, transaction: t, lastValidation: null, lastOrder: null }));
  }, []);

  const recordValidation = useCallback<FlowApi["recordValidation"]>((r, productName, extra) => {
    setState((s) => {
      const entryId = `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
      const entry: HistoryEntry = {
        id: entryId,
        at: Date.now(),
        productName,
        intentText: s.intentText,
        finalTotal: r.transaction.itemTotal + r.transaction.shipping + r.transaction.fees,
        currency: r.transaction.currency,
        outcome: r.passed ? "authorized" : "blocked",
        violationCount: r.validation.violations.length,
        aiProvider: r.explanation.aiProvider,
        paymentMode: r.explanation.simulated ? "demo-simulated" : "paypal-sandbox",
        ...extra,
      };
      const history = [entry, ...s.history].slice(0, 20);
      try {
        sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      } catch {
        // Storage unavailable (private mode) — session history just won't persist.
      }
      return { ...s, lastValidation: r, history };
    });
  }, []);

  const recordOrderOutcome = useCallback<FlowApi["recordOrderOutcome"]>((o) => {
    setState((s) => {
      const entryId = `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
      const entry: HistoryEntry = {
        id: entryId,
        at: Date.now(),
        productName: o.order.productName,
        intentText: s.intentText,
        finalTotal: o.transaction.itemTotal + o.transaction.shipping + o.transaction.fees,
        currency: o.transaction.currency,
        outcome: o.order.status === "captured" ? "authorized" : "blocked",
        violationCount: o.validation.violations.length,
        aiProvider: o.explanation.aiProvider,
        paymentMode: o.paymentMode,
        orderId: o.order.id,
        orderStatus: o.order.status,
        captureId: o.capture?.captureId,
      };
      const history = [entry, ...s.history].slice(0, 20);
      try {
        sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      } catch {
        // Storage unavailable (private mode) — session history just won't persist.
      }
      return {
        ...s,
        lastOrder: { ...o, requirements: s.requirements },
        lastValidation: null,
        history,
      };
    });
  }, []);

  const reset = useCallback(() => {
    setState((s) => ({ ...empty, history: s.history }));
  }, []);

  const api = useMemo<FlowApi>(
    () => ({
      ...state,
      setParsedIntent,
      selectProduct,
      setTransaction,
      recordValidation,
      recordOrderOutcome,
      reset,
    }),
    [state, setParsedIntent, selectProduct, setTransaction, recordValidation, recordOrderOutcome, reset]
  );

  return <FlowContext.Provider value={api}>{children}</FlowContext.Provider>;
}

export function useFlow(): FlowApi {
  const ctx = useContext(FlowContext);
  if (!ctx) throw new Error("useFlow must be used within FlowProvider");
  return ctx;
}
