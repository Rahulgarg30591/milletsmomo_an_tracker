import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme,
} from '@mui/material';
import { ArrowLeft, ChevronDown, FileDown, Paperclip, Receipt, Undo2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { SUPPLIER_TRACKING_START } from 'shared';
import {
  getSupplierReport,
  listSupplierPayments,
  recordSupplierPayment,
  deleteSupplierPayment,
  getSupplierReceipt,
  setSupplierReceipt,
  type SupplierDay,
  type SupplierPayment,
  type ReceiptUpload,
} from '../api/supplierPaymentApi';
import { addDays, formatDateLabel, getToday } from '../utils/dateUtils';
import { formatRupees } from '../utils/cylinder';
import {
  buildSupplierStatementPdf,
  shareOrDownloadPdf,
  statementFigures,
  statementFileName,
  type WastageMode,
} from '../utils/supplierStatementPdf';
import { prepareReceipt, receiptBlob } from '../utils/receiptFile';
import { trackPageView } from '../utils/tracking';
import SkeletonLoader from '../components/animations/SkeletonLoader';
import Toast from '../components/Toast';

type Filter = 'all' | 'pending' | 'paid';

function clampStart(date: string): string {
  return date < SUPPLIER_TRACKING_START ? SUPPLIER_TRACKING_START : date;
}

function errorMessage(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? fallback;
}

/**
 * What the shop owes Millets Momo, day by day: supply cost less the porter they
 * reimburse and the wasted pieces. Admin marks whole days paid with a receipt
 * and shares a PDF statement.
 */
export default function AdminSupplierPaymentsPage() {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const today = getToday();

  const [from, setFrom] = useState(() => clampStart(addDays(today, -29)));
  const [to, setTo] = useState(today);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [undoTarget, setUndoTarget] = useState<SupplierPayment | null>(null);
  const [receiptView, setReceiptView] = useState<{ url: string; name: string; isPdf: boolean } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfMenu, setPdfMenu] = useState<HTMLElement | null>(null);
  const pdfRunning = useRef(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const attachFor = useRef<number | null>(null);
  const attachInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    trackPageView('admin_supplier_payments', 'Viewed supplier payments');
  }, []);

  const rangeValid = from <= to && to >= SUPPLIER_TRACKING_START;
  const { data: report, isLoading, isError } = useQuery({
    queryKey: ['supplierReport', from, to],
    queryFn: () => getSupplierReport(from, to),
    placeholderData: keepPreviousData,
    enabled: rangeValid,
  });
  const { data: payments = [] } = useQuery({ queryKey: ['supplierPayments'], queryFn: listSupplierPayments });

  // Newest first on screen; the PDF lists oldest first.
  const days = useMemo(() => {
    const all = [...(report?.days ?? [])].reverse();
    if (filter === 'pending') return all.filter((d) => !d.payment);
    if (filter === 'paid') return all.filter((d) => d.payment);
    return all;
  }, [report, filter]);
  const pendingDays = useMemo(() => (report?.days ?? []).filter((d) => !d.payment), [report]);

  // Drop selections that left the range or got paid.
  useEffect(() => {
    const pending = new Set(pendingDays.map((d) => d.orderDate));
    setSelected((prev) => {
      const next = new Set([...prev].filter((d) => pending.has(d)));
      return next.size === prev.size ? prev : next;
    });
  }, [pendingDays]);

  const selectedDays = pendingDays.filter((d) => selected.has(d.orderDate));
  const selectedTotal = Math.round(selectedDays.reduce((s, d) => s + d.payable, 0) * 100) / 100;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['supplierReport'] });
    qc.invalidateQueries({ queryKey: ['supplierPayments'] });
  };

  const undoMutation = useMutation({
    mutationFn: (id: number) => deleteSupplierPayment(id),
    onSuccess: () => {
      refresh();
      setUndoTarget(null);
      setToast({ message: 'Payment undone — days are pending again', type: 'success' });
    },
    onError: (err) => setToast({ message: errorMessage(err, 'Failed to undo payment'), type: 'error' }),
  });

  const attachMutation = useMutation({
    mutationFn: ({ id, receipt }: { id: number; receipt: ReceiptUpload }) => setSupplierReceipt(id, receipt),
    onSuccess: () => {
      refresh();
      setToast({ message: 'Receipt attached', type: 'success' });
    },
    onError: (err) => setToast({ message: errorMessage(err, 'Failed to attach receipt'), type: 'error' }),
  });

  const onAttachPicked = async (file: File | undefined) => {
    const id = attachFor.current;
    if (!file || id === null) return;
    try {
      attachMutation.mutate({ id, receipt: await prepareReceipt(file) });
    } catch (err) {
      setToast({ message: (err as Error).message, type: 'error' });
    }
  };

  const viewReceipt = async (p: SupplierPayment) => {
    try {
      const r = await getSupplierReceipt(p.id);
      setReceiptView({ url: URL.createObjectURL(receiptBlob(r)), name: r.fileName, isPdf: r.mimeType === 'application/pdf' });
    } catch {
      setToast({ message: 'Couldn’t load the receipt', type: 'error' });
    }
  };

  // Free each receipt's object URL when it is replaced, closed, or the page unmounts.
  useEffect(() => {
    const url = receiptView?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [receiptView]);

  const closeReceipt = () => setReceiptView(null);

  /** PDF of the ticked days, or of every day shown when none are ticked. */
  const downloadPdf = async (mode: WastageMode) => {
    setPdfMenu(null);
    const source = selectedDays.length > 0 ? selectedDays : [...days].reverse();
    // A quick second tap while the menu closes must not start another PDF.
    if (source.length === 0 || pdfRunning.current) return;
    pdfRunning.current = true;
    setPdfBusy(true);
    try {
      const start = source[0].orderDate;
      const end = source[source.length - 1].orderDate;
      const blob = await buildSupplierStatementPdf(source, start, end, mode);
      const result = await shareOrDownloadPdf(blob, statementFileName(start, end, mode));
      if (result === 'downloaded') setToast({ message: 'Statement PDF downloaded', type: 'success' });
    } catch {
      setToast({ message: 'Couldn’t create the PDF', type: 'error' });
    } finally {
      pdfRunning.current = false;
      setPdfBusy(false);
    }
  };

  const toggle = (date: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });

  const cardBorder = `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : theme.palette.divider}`;
  const presets: { label: string; from: string }[] = [
    { label: 'Last 10 days', from: clampStart(addDays(today, -9)) },
    { label: 'This month', from: clampStart(`${today.slice(0, 7)}-01`) },
    { label: 'Last 120 days', from: clampStart(addDays(today, -119)) },
  ];

  return (
    <Box sx={{ minHeight: '100vh', backgroundColor: 'background.default', p: 1.5, pb: selected.size > 0 ? 18 : 10, pt: 1 }}>
      <Box sx={{ maxWidth: 600, mx: 'auto' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
          <Button
            size="small"
            startIcon={<ArrowLeft size={16} />}
            onClick={() => navigate('/admin')}
            sx={{ textTransform: 'none', fontWeight: 600, color: 'text.secondary', minWidth: 0, px: 1 }}
          >
            Back
          </Button>
          <Typography sx={{ fontWeight: 800, fontSize: '1.15rem', color: 'text.primary', letterSpacing: '-0.3px', flex: 1 }}>
            Supplier Payments
          </Typography>
          <Button
            size="small"
            variant="outlined"
            startIcon={<FileDown size={16} />}
            disabled={pdfBusy || days.length === 0}
            onClick={(e) => setPdfMenu(e.currentTarget)}
            data-testid="supplier-pdf"
            sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
          >
            {pdfBusy ? 'Making…' : selected.size > 0 ? `PDF (${selected.size})` : 'PDF'}
          </Button>
          <Menu
            anchorEl={pdfMenu}
            open={pdfMenu !== null}
            onClose={() => setPdfMenu(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            <MenuItem onClick={() => downloadPdf('daily')} data-testid="supplier-pdf-daily">
              <ListItemText primary="Wastage per day" secondary="Each day's wastage in rupees" />
            </MenuItem>
            <MenuItem onClick={() => downloadPdf('cumulative')} data-testid="supplier-pdf-cumulative">
              <ListItemText primary="Wastage totals" secondary="Total packets wasted per item for the period" />
            </MenuItem>
          </Menu>
        </Box>

        {/* Range */}
        <Paper sx={{ p: 1.5, borderRadius: 2, mb: 1.5, border: cardBorder }}>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <TextField
              label="From"
              type="date"
              size="small"
              fullWidth
              value={from}
              onChange={(e) => e.target.value && setFrom(clampStart(e.target.value))}
              inputProps={{ min: SUPPLIER_TRACKING_START, max: to, 'data-testid': 'supplier-from' }}
              InputLabelProps={{ shrink: true }}
            />
            <TextField
              label="To"
              type="date"
              size="small"
              fullWidth
              value={to}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              inputProps={{ min: from, 'data-testid': 'supplier-to' }}
              InputLabelProps={{ shrink: true }}
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 0.75, mt: 1, flexWrap: 'wrap' }}>
            {presets.map((p) => (
              <Chip
                key={p.label}
                label={p.label}
                size="small"
                variant={from === p.from && to === today ? 'filled' : 'outlined'}
                onClick={() => {
                  setFrom(p.from);
                  setTo(today);
                }}
              />
            ))}
          </Box>
          <Typography sx={{ fontSize: '0.7rem', color: 'text.secondary', mt: 1 }}>
            Paid up to 30 Nov 2026 outside the app; tracking starts 1 Dec 2026.
          </Typography>
        </Paper>

        {!rangeValid ? (
          <Typography sx={{ color: 'error.main', textAlign: 'center', mt: 3 }}>Choose a valid date range.</Typography>
        ) : isLoading ? (
          <SkeletonLoader count={4} height={64} />
        ) : isError || !report ? (
          <Typography sx={{ color: 'error.main', textAlign: 'center', mt: 4 }}>Couldn{'’'}t load supplier payments.</Typography>
        ) : (
          <>
            {/* Totals */}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 1.5 }}>
              <Paper sx={{ p: 1.5, borderRadius: 2, border: cardBorder, borderTop: `3px solid ${theme.palette.warning.main}` }}>
                <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', fontWeight: 700 }}>PENDING</Typography>
                <Typography data-testid="supplier-pending-total" sx={{ fontWeight: 800, fontSize: '1.35rem', color: 'text.primary' }}>
                  {formatRupees(report.totals.pendingAmount)}
                </Typography>
                <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary' }}>
                  {report.totals.pendingDays} {report.totals.pendingDays === 1 ? 'day' : 'days'}
                </Typography>
              </Paper>
              <Paper sx={{ p: 1.5, borderRadius: 2, border: cardBorder, borderTop: `3px solid ${theme.palette.success.main}` }}>
                <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', fontWeight: 700 }}>PAID</Typography>
                <Typography data-testid="supplier-paid-total" sx={{ fontWeight: 800, fontSize: '1.35rem', color: 'text.primary' }}>
                  {formatRupees(report.totals.paidAmount)}
                </Typography>
                <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary' }}>
                  {report.totals.paidDays} {report.totals.paidDays === 1 ? 'day' : 'days'}
                  {report.lastPaidDate && ` · up to ${formatDateLabel(report.lastPaidDate)}`}
                </Typography>
              </Paper>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
              <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v) => v && setFilter(v)}>
                <ToggleButton value="all" sx={{ textTransform: 'none', px: 1.5 }}>All</ToggleButton>
                <ToggleButton value="pending" sx={{ textTransform: 'none', px: 1.5 }}>Pending</ToggleButton>
                <ToggleButton value="paid" sx={{ textTransform: 'none', px: 1.5 }}>Paid</ToggleButton>
              </ToggleButtonGroup>
              <Box sx={{ flex: 1 }} />
              {pendingDays.length > 0 && filter !== 'paid' && (
                <Button
                  size="small"
                  data-testid="supplier-select-all"
                  onClick={() =>
                    setSelected(selected.size === pendingDays.length ? new Set() : new Set(pendingDays.map((d) => d.orderDate)))
                  }
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  {selected.size === pendingDays.length ? 'Clear' : 'Select all pending'}
                </Button>
              )}
            </Box>

            {/* Days */}
            {days.length === 0 ? (
              <Paper sx={{ p: 3, textAlign: 'center', borderRadius: 2, border: `2px dashed ${theme.palette.divider}`, background: 'transparent' }}>
                <Typography sx={{ color: 'text.secondary', fontSize: '0.85rem' }}>No supply days in this range.</Typography>
              </Paper>
            ) : (
              <Paper sx={{ borderRadius: 2, overflow: 'hidden', border: cardBorder, mb: 2 }}>
                {days.map((d) => (
                  <DayRow
                    key={d.orderDate}
                    day={d}
                    checked={selected.has(d.orderDate)}
                    onToggle={() => toggle(d.orderDate)}
                    open={expanded === d.orderDate}
                    onOpen={() => setExpanded(expanded === d.orderDate ? null : d.orderDate)}
                  />
                ))}
              </Paper>
            )}
          </>
        )}

        {/* Payments */}
        <Typography sx={{ fontWeight: 700, fontSize: '0.75rem', color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em', mb: 1, mt: 1 }}>
          Payments made
        </Typography>
        {payments.length === 0 ? (
          <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary', mb: 2 }}>No payments recorded yet.</Typography>
        ) : (
          <Paper sx={{ borderRadius: 2, overflow: 'hidden', border: cardBorder }}>
            {payments.map((p) => (
              <Box key={p.id} data-testid="supplier-payment-row" sx={{ px: 1.5, py: 1.25, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
                  <Typography sx={{ fontWeight: 800, fontSize: '0.95rem', flex: 1 }}>{formatRupees(p.amount)}</Typography>
                  <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>paid {formatDateLabel(p.paidOn)}</Typography>
                </Box>
                <Typography sx={{ fontSize: '0.78rem', color: 'text.secondary' }}>
                  {p.fromDate === p.toDate ? formatDateLabel(p.fromDate) : `${formatDateLabel(p.fromDate)} – ${formatDateLabel(p.toDate)}`}
                  {' · '}
                  {p.dayCount} {p.dayCount === 1 ? 'day' : 'days'} · by {p.createdByName}
                </Typography>
                {p.note && <Typography sx={{ fontSize: '0.78rem', mt: 0.25 }}>{p.note}</Typography>}
                <Box sx={{ display: 'flex', gap: 1, mt: 0.75 }}>
                  {p.hasReceipt ? (
                    <Button size="small" startIcon={<Receipt size={14} />} onClick={() => viewReceipt(p)} sx={{ textTransform: 'none', fontWeight: 600 }}>
                      View receipt
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      startIcon={<Paperclip size={14} />}
                      disabled={attachMutation.isPending}
                      onClick={() => {
                        attachFor.current = p.id;
                        attachInput.current?.click();
                      }}
                      sx={{ textTransform: 'none', fontWeight: 600 }}
                    >
                      Attach receipt
                    </Button>
                  )}
                  <Button
                    size="small"
                    color="error"
                    startIcon={<Undo2 size={14} />}
                    onClick={() => setUndoTarget(p)}
                    sx={{ textTransform: 'none', fontWeight: 600, ml: 'auto' }}
                  >
                    Undo
                  </Button>
                </Box>
              </Box>
            ))}
          </Paper>
        )}
        <input
          ref={attachInput}
          type="file"
          accept="image/*,application/pdf"
          hidden
          onChange={(e) => {
            onAttachPicked(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </Box>

      {/* Mark-paid bar */}
      {selected.size > 0 && (
        <Paper
          elevation={8}
          sx={{ position: 'fixed', left: 0, right: 0, bottom: { xs: 64, md: 16 }, mx: 'auto', maxWidth: 600, p: 1.5, borderRadius: 2, zIndex: 10, width: 'calc(100% - 24px)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box sx={{ flex: 1 }}>
              <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>
                {selected.size} {selected.size === 1 ? 'day' : 'days'} selected
              </Typography>
              <Typography data-testid="supplier-selected-total" sx={{ fontWeight: 800, fontSize: '1.1rem' }}>
                {formatRupees(selectedTotal)}
              </Typography>
            </Box>
            <Button
              variant="contained"
              data-testid="supplier-mark-paid"
              startIcon={<CheckCircle2 size={18} />}
              onClick={() => setPayOpen(true)}
              sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
            >
              Mark as paid
            </Button>
          </Box>
        </Paper>
      )}

      <PayDialog
        open={payOpen}
        days={selectedDays}
        total={selectedTotal}
        onClose={() => setPayOpen(false)}
        onPaid={(p) => {
          setPayOpen(false);
          setSelected(new Set());
          refresh();
          setToast({ message: `Marked ${p.dayCount} ${p.dayCount === 1 ? 'day' : 'days'} paid · ${formatRupees(p.amount)}`, type: 'success' });
        }}
        onError={(message) => setToast({ message, type: 'error' })}
      />

      <Dialog open={undoTarget !== null} onClose={() => setUndoTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700, fontSize: '1rem' }}>Undo this payment?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>
            {undoTarget && `${formatRupees(undoTarget.amount)} for ${undoTarget.dayCount} ${undoTarget.dayCount === 1 ? 'day' : 'days'}. `}
            The days go back to pending and the attached receipt is deleted.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUndoTarget(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Keep</Button>
          <Button
            color="error"
            variant="contained"
            disabled={undoMutation.isPending}
            onClick={() => undoTarget && undoMutation.mutate(undoTarget.id)}
            sx={{ textTransform: 'none', fontWeight: 700 }}
          >
            {undoMutation.isPending ? 'Undoing…' : 'Undo payment'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={receiptView !== null} onClose={closeReceipt} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 700, fontSize: '0.95rem' }}>{receiptView?.name}</DialogTitle>
        <DialogContent>
          {receiptView && !receiptView.isPdf && (
            <Box component="img" src={receiptView.url} alt="Payment receipt" sx={{ width: '100%', borderRadius: 1 }} />
          )}
          {receiptView?.isPdf && (
            <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>This receipt is a PDF. Save it to open it.</Typography>
          )}
        </DialogContent>
        <DialogActions>
          {receiptView && (
            <Button component="a" href={receiptView.url} download={receiptView.name} sx={{ textTransform: 'none', fontWeight: 700 }}>
              Save
            </Button>
          )}
          <Button onClick={closeReceipt} sx={{ textTransform: 'none', fontWeight: 700 }}>Close</Button>
        </DialogActions>
      </Dialog>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </Box>
  );
}

function DayRow({ day, checked, onToggle, open, onOpen }: { day: SupplierDay; checked: boolean; onToggle: () => void; open: boolean; onOpen: () => void }) {
  const f = statementFigures(day);
  const deductions = [f.porter ? `porter −${formatRupees(f.porter)}` : '', f.wastage ? `wastage −${formatRupees(f.wastage)}` : '']
    .filter(Boolean)
    .join(' · ');
  // Porter is paid on every delivery, so its absence (or porter without a
  // delivery) usually means an expense was missed or dated wrongly.
  const hasSupply = day.supplyLines.length > 0;
  const hasPorter = day.porterLines.length > 0;
  const warning = day.payment
    ? null
    : hasPorter && !hasSupply
      ? { text: 'Porter but no supply on this day — check the expense date', strong: true }
      : hasSupply && !hasPorter
        ? { text: 'No porter expense recorded', strong: false }
        : null;
  return (
    <Box data-testid="supplier-day-row" data-date={day.orderDate} data-paid={day.payment ? 'true' : 'false'} sx={{ borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', pl: 0.5, pr: 1, py: 0.75 }}>
        {day.payment ? (
          <Box sx={{ width: 42, display: 'flex', justifyContent: 'center' }}>
            <CheckCircle2 size={18} color="#16A34A" />
          </Box>
        ) : (
          <Checkbox size="small" checked={checked} onChange={onToggle} inputProps={{ 'aria-label': `Select ${day.orderDate}` }} />
        )}
        <Box sx={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={onOpen}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            <Typography sx={{ fontWeight: 700, fontSize: '0.9rem' }}>{formatDateLabel(day.orderDate)}</Typography>
            <Chip
              label={day.payment ? `Paid ${formatDateLabel(day.payment.paidOn)}` : 'Pending'}
              size="small"
              color={day.payment ? 'success' : 'warning'}
              variant="outlined"
              sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700 }}
            />
            {day.changedSincePaid && <AlertTriangle size={14} color="#D97706" aria-label="Changed after payment" />}
          </Box>
          {warning && (
            <Typography data-testid="supplier-day-warning" sx={{ fontSize: '0.7rem', fontWeight: 700, color: warning.strong ? 'warning.main' : 'text.secondary' }}>
              {warning.text}
            </Typography>
          )}
          <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary' }}>
            Supply {formatRupees(f.supplyCost)}
            {deductions && ` · ${deductions}`}
          </Typography>
        </Box>
        <Typography data-testid="supplier-day-payable" sx={{ fontWeight: 800, fontSize: '0.95rem', mr: 0.5 }}>{formatRupees(f.payable)}</Typography>
        <IconButton size="small" onClick={onOpen} aria-label="Details">
          <ChevronDown size={16} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .2s' }} />
        </IconButton>
      </Box>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ px: 2, pb: 1.5, pt: 0.25, fontSize: '0.78rem' }}>
          {day.changedSincePaid && day.payment && (
            <Typography sx={{ fontSize: '0.75rem', color: 'warning.main', fontWeight: 700, mb: 0.75 }}>
              Changed after payment: paid {formatRupees(day.payment.paid.payable)}, now {formatRupees(day.payable)}.
            </Typography>
          )}
          {day.supplyLines.map((l) => (
            <Box key={l.supplyItemId} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
              <Typography sx={{ flex: 1, fontSize: 'inherit' }}>
                {l.displayName}
                {l.receivedQty !== null && l.receivedQty !== l.orderedQty && (
                  <Box component="span" sx={{ color: 'text.secondary' }}> (ordered {l.orderedQty})</Box>
                )}
              </Typography>
              <Typography sx={{ fontSize: 'inherit', color: 'text.secondary' }}>
                {l.billedQty} × {formatRupees(l.unitPrice)}
              </Typography>
              <Typography sx={{ fontSize: 'inherit', fontWeight: 700, minWidth: 64, textAlign: 'right' }}>{formatRupees(l.lineTotal)}</Typography>
            </Box>
          ))}
          {day.wastageLines.map((l) => (
            <Box key={`w${l.supplyItemId}`} sx={{ display: 'flex', gap: 1, py: 0.25, color: 'error.main' }}>
              <Typography sx={{ flex: 1, fontSize: 'inherit' }}>Wastage: {l.displayName}</Typography>
              <Typography sx={{ fontSize: 'inherit' }}>
                {l.wastagePieces} pcs × {formatRupees(l.pricePerPiece)}
              </Typography>
              <Typography sx={{ fontSize: 'inherit', fontWeight: 700, minWidth: 64, textAlign: 'right' }}>−{formatRupees(l.lineTotal)}</Typography>
            </Box>
          ))}
          {day.porterLines.map((l) => (
            <Box key={`p${l.expenseId}`} data-testid="supplier-porter-line" sx={{ display: 'flex', gap: 1, py: 0.25, color: 'error.main' }}>
              <Typography sx={{ flex: 1, fontSize: 'inherit' }}>
                Porter (expense: {'“'}{l.description}{'”'}
                {l.enteredOn !== day.orderDate && `, entered ${formatDateLabel(l.enteredOn)}`})
              </Typography>
              <Typography sx={{ fontSize: 'inherit', fontWeight: 700, minWidth: 64, textAlign: 'right' }}>−{formatRupees(l.amount)}</Typography>
            </Box>
          ))}
          {day.supplyLines.length === 0 && day.wastageLines.length === 0 && day.porterLines.length === 0 && (
            <Typography sx={{ fontSize: 'inherit', color: 'text.secondary' }}>No supply details left for this day.</Typography>
          )}
        </Box>
      </Collapse>
    </Box>
  );
}

function PayDialog({
  open,
  days,
  total,
  onClose,
  onPaid,
  onError,
}: {
  open: boolean;
  days: SupplierDay[];
  total: number;
  onClose: () => void;
  onPaid: (p: SupplierPayment) => void;
  onError: (message: string) => void;
}) {
  const [paidOn, setPaidOn] = useState(getToday());
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState<ReceiptUpload | null>(null);
  const [preparing, setPreparing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setPaidOn(getToday());
      setNote('');
      setReceipt(null);
    }
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      recordSupplierPayment({ dates: days.map((d) => d.orderDate), paidOn, note: note.trim() || null, receipt }),
    onSuccess: onPaid,
    onError: (err) => onError(errorMessage(err, 'Failed to record payment')),
  });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setPreparing(true);
    try {
      setReceipt(await prepareReceipt(file));
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setPreparing(false);
    }
  };

  const first = days[0]?.orderDate;
  const last = days[days.length - 1]?.orderDate;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 700, fontSize: '1rem' }}>Mark as paid</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>
          {days.length} {days.length === 1 ? 'day' : 'days'}
          {first && (first === last ? ` · ${formatDateLabel(first)}` : ` · ${formatDateLabel(first)} – ${formatDateLabel(last)}`)}
        </Typography>
        <Typography data-testid="pay-dialog-total" sx={{ fontWeight: 800, fontSize: '1.5rem', mb: 2 }}>
          {formatRupees(total)}
        </Typography>
        <TextField
          label="Paid on"
          type="date"
          size="small"
          fullWidth
          value={paidOn}
          onChange={(e) => e.target.value && setPaidOn(e.target.value)}
          InputLabelProps={{ shrink: true }}
          sx={{ mb: 1.5 }}
        />
        <TextField
          label="Note (optional)"
          size="small"
          fullWidth
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          placeholder="e.g. UPI ref 4321"
          sx={{ mb: 1.5 }}
        />
        <Button
          fullWidth
          variant="outlined"
          startIcon={<Paperclip size={16} />}
          disabled={preparing}
          onClick={() => fileInput.current?.click()}
          sx={{ textTransform: 'none', fontWeight: 600, justifyContent: 'flex-start' }}
        >
          {preparing ? 'Reading…' : receipt ? receipt.fileName : 'Attach receipt (photo or PDF)'}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*,application/pdf"
          hidden
          data-testid="pay-receipt-input"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button
          variant="contained"
          data-testid="pay-confirm"
          disabled={mutation.isPending || preparing || days.length === 0}
          onClick={() => mutation.mutate()}
          sx={{ textTransform: 'none', fontWeight: 700 }}
        >
          {mutation.isPending ? 'Saving…' : `Confirm ${formatRupees(total)} paid`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
