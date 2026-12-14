import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Box,
  Button,
  Typography,
  Paper,
  useTheme,
  IconButton,
  TextField,
} from '@mui/material';
import { ArrowLeft, Plus, Trash2, Save, ClipboardCopy, FlaskConical, Droplets, Flame, Truck } from 'lucide-react';
import { isAxiosError } from 'axios';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getDayExpenses, saveDayExpenses } from '../api/expenseApi';
import { formatDateLabel } from '../utils/dateUtils';
import Toast from '../components/Toast';
import CylinderRefills, { useCylinderRefills } from '../components/CylinderRefills';
import { vibrate, haptics } from '../theme/tokens';
import ClipboardFallbackDialog from '../components/ClipboardFallbackDialog';
import { copyToClipboard } from '../utils/clipboard';
import { buildExpensesText } from '../utils/expensesText';
import type { ExpenseItem } from '../types';

interface LocalExpense {
  localId: number;
  description: string;
  amount: string;
}

// Porter has no fixed price; staff type what they paid. Its description must
// start with "Porter": the supplier statement deducts these from the bill.
const PRESETS: { label: string; description: string; amount: number | null; icon: typeof Droplets }[] = [
  { label: 'Porter', description: 'Porter', amount: null, icon: Truck },
  { label: 'Oil', description: 'Oil', amount: 130, icon: FlaskConical },
  { label: 'Water', description: 'Water', amount: 40, icon: Droplets },
];



export default function ExpensesPage() {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const navigate = useNavigate();
  const { date } = useParams<{ date: string }>();
  const targetDate = date || '';
  const qc = useQueryClient();

  const [expenses, setExpenses] = useState<LocalExpense[]>([]);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [clipboardFallback, setClipboardFallback] = useState<string | null>(null);
  const [cylinderOpen, setCylinderOpen] = useState(false);
  const idCounter = useRef(0);

  const { data: refills = [] } = useCylinderRefills(targetDate);
  const cylinderTotal = refills.reduce((sum, r) => sum + r.amount, 0);

  const { data: existingData, isLoading } = useQuery({
    queryKey: ['dayExpenses', targetDate],
    queryFn: () => getDayExpenses(targetDate),
    enabled: !!targetDate,
  });

  // Fill the form from the server once per date. A later refetch (e.g. when a
  // patchy connection comes back) must not overwrite what is being typed.
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    if (seededFor.current === targetDate) return;
    if (existingData?.items) {
      seededFor.current = targetDate;
      idCounter.current = 0;
      setExpenses(
        existingData.items.map((item: ExpenseItem) => ({
          localId: idCounter.current++,
          description: item.description,
          amount: String(item.amount),
        })),
      );
    } else if (!isLoading) {
      setExpenses([]);
    }
  }, [existingData, isLoading, targetDate]);

  const total = expenses.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0) + cylinderTotal;

  const addExpense = useCallback((description = '', amount = '') => {
    vibrate(haptics.light);
    setExpenses((prev) => [...prev, { localId: idCounter.current++, description, amount }]);
  }, []);

  const updateExpense = useCallback((localId: number, field: 'description' | 'amount', value: string) => {
    setExpenses((prev) => prev.map((e) => (e.localId === localId ? { ...e, [field]: value } : e)));
  }, []);

  const deleteExpense = useCallback((localId: number) => {
    vibrate(haptics.light);
    setExpenses((prev) => prev.filter((e) => e.localId !== localId));
  }, []);

  const saveMutation = useMutation({
    mutationFn: () =>
      saveDayExpenses({
        orderDate: targetDate,
        items: expenses
          .filter((e) => e.description.trim() && parseFloat(e.amount) > 0)
          .map((e) => ({ description: e.description.trim(), amount: parseFloat(e.amount) })),
      }),
    onSuccess: () => {
      vibrate(haptics.success);
      setToast({ message: 'Expenses saved!', type: 'success' });
      qc.invalidateQueries({ queryKey: ['dayExpenses', targetDate] });
      navigate(`/day/${targetDate}`);
    },
    onError: (error: unknown) => {
      vibrate(haptics.error);
      const detail = isAxiosError(error) && typeof error.response?.data?.error === 'string'
        ? error.response.data.error
        : undefined;
      setToast({
        message: detail ? `Failed to save expenses: ${detail}` : 'Failed to save expenses',
        type: 'error',
      });
    },
  });

  const createCopyText = useCallback((): string => {
    const valid = expenses
      .filter((e) => e.description.trim() && parseFloat(e.amount) > 0)
      .map((e) => ({ description: e.description, amount: parseFloat(e.amount) }));
    return buildExpensesText(targetDate, valid, refills).text;
  }, [expenses, refills, targetDate]);

  const handleCopy = useCallback(async () => {
    vibrate(haptics.light);
    const text = createCopyText();
    const copied = await copyToClipboard(text);
    if (copied) {
      vibrate(haptics.success);
      setToast({ message: 'Expenses copied to clipboard!', type: 'success' });
    } else {
      setClipboardFallback(text);
    }
  }, [createCopyText]);

  const handleSave = useCallback(() => {
    // A half-filled row would be dropped silently; for Porter that loses the
    // supplier deduction, so stop and say which row needs fixing.
    const incomplete = expenses.find((e) => {
      const hasText = e.description.trim() !== '';
      const hasAmount = parseFloat(e.amount) > 0;
      return hasText !== hasAmount && (hasText || e.amount.trim() !== '');
    });
    if (incomplete) {
      vibrate(haptics.error);
      setToast({
        message: incomplete.description.trim()
          ? `Enter an amount for “${incomplete.description.trim()}”`
          : 'Enter what the expense was for, or delete the row',
        type: 'error',
      });
      return;
    }
    const valid = expenses.filter((e) => e.description.trim() && parseFloat(e.amount) > 0);
    if (valid.length === 0) {
      setToast({ message: 'Add at least one expense', type: 'error' });
      return;
    }
    saveMutation.mutate();
  }, [expenses, saveMutation]);

  return (
    <Box sx={{ minHeight: '100vh', backgroundColor: 'background.default', p: 1.5, pb: 8, pt: 1, overflowY: 'auto', '&::-webkit-scrollbar': { display: 'none' }, scrollbarWidth: 'none' }}>
      <Box sx={{ maxWidth: 600, mx: 'auto' }}>
        {/* Header */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <Button
            size="small"
            startIcon={<ArrowLeft size={16} />}
            onClick={() => navigate(`/day/${targetDate}`)}
            sx={{ textTransform: 'none', fontWeight: 600, color: 'text.secondary', minWidth: 0, px: 1 }}
          >
            Back
          </Button>
          <Typography sx={{ fontWeight: 800, fontSize: '1.15rem', color: 'text.primary', letterSpacing: '-0.3px' }}>
            Day Expenses
          </Typography>
          <Typography sx={{ fontSize: '0.8rem', color: 'text.secondary', ml: 'auto' }}>
            {formatDateLabel(targetDate)}
          </Typography>
        </Box>

        {/* Preset buttons */}
        <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
          {PRESETS.map((preset) => {
            const Icon = preset.icon;
            return (
              <Button
                key={preset.label}
                size="small"
                variant="outlined"
                startIcon={<Icon size={16} />}
                onClick={() => addExpense(preset.description, preset.amount === null ? '' : String(preset.amount))}
                sx={{
                  textTransform: 'none',
                  fontWeight: 700,
                  borderRadius: 2,
                  borderColor: 'primary.main',
                  color: 'primary.main',
                  background: isDark ? 'rgba(27,107,58,0.08)' : '#F0FDF4',
                  fontSize: { xs: '0.75rem', md: '0.85rem' },
                }}
              >
                {preset.amount === null ? preset.label : `${preset.label} ₹${preset.amount}`}
              </Button>
            );
          })}
          <Button
            size="small"
            variant="outlined"
            startIcon={<Flame size={16} />}
            onClick={() => {
              vibrate(haptics.light);
              setCylinderOpen(true);
            }}
            sx={{
              textTransform: 'none',
              fontWeight: 700,
              borderRadius: 2,
              borderColor: isDark ? '#FB923C' : '#EA580C',
              color: isDark ? '#FB923C' : '#EA580C',
              background: isDark ? 'rgba(234,88,12,0.08)' : '#FFF7ED',
              fontSize: { xs: '0.75rem', md: '0.85rem' },
            }}
          >
            Cylinder
          </Button>
        </Box>

        <Typography data-testid="porter-hint" sx={{ fontSize: '0.72rem', color: 'text.secondary', mt: -1, mb: 2 }}>
          Paid the supply porter? Add it as {'“'}Porter{'”'}. Paying for another day{'’'}s supply? Write the date, e.g. {'“'}Porter 29/11{'”'}.
        </Typography>

        <CylinderRefills
          date={targetDate}
          refills={refills}
          addOpen={cylinderOpen}
          onAddClose={() => setCylinderOpen(false)}
          onToast={setToast}
        />

        {/* Expense list */}
        {expenses.length === 0 && refills.length === 0 && !isLoading ? (
          <Paper
            sx={{
              p: 3,
              textAlign: 'center',
              border: `2px dashed ${isDark ? 'rgba(255,255,255,0.12)' : theme.palette.divider}`,
              background: 'transparent',
              borderRadius: 2,
              mb: 2,
            }}
          >
            <Typography sx={{ color: 'text.secondary', fontSize: '0.85rem' }}>
              No expenses added yet. Use presets or add manually.
            </Typography>
          </Paper>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 2 }}>
            {expenses.map((expense) => (
              <Paper
                key={expense.localId}
                sx={{
                  p: 1.25,
                  borderRadius: 2,
                  display: 'flex',
                  flexDirection: 'row',
                  gap: 1,
                  alignItems: 'center',
                  background: isDark ? 'rgba(255,255,255,0.03)' : '#FAFAFA',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : theme.palette.divider}`,
                }}
              >
                <TextField
                  size="small"
                  placeholder="Expense detail"
                  value={expense.description}
                  onChange={(e) => updateExpense(expense.localId, 'description', e.target.value)}
                  fullWidth
                  sx={{ flex: 1, '& .MuiOutlinedInput-root': { borderRadius: 1.5 } }}
                />
                <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                  <Box
                    component="input"
                    type="number"
                    inputMode="decimal"
                    placeholder="0"
                    value={expense.amount}
                    onChange={(e) => updateExpense(expense.localId, 'amount', e.target.value)}
                    sx={{
                      width: 80,
                      textAlign: 'center',
                      fontSize: '0.9rem',
                      fontWeight: 700,
                      border: `1px solid ${isDark ? 'rgba(255,255,255,0.12)' : theme.palette.divider}`,
                      borderRadius: 1.5,
                      background: 'transparent',
                      color: 'inherit',
                      outline: 'none',
                      py: 0.75,
                      '&::-webkit-inner-spin-button, &::-webkit-outer-spin-button': { WebkitAppearance: 'none' },
                      MozAppearance: 'textfield',
                    }}
                  />
                  <IconButton
                    size="small"
                    onClick={() => deleteExpense(expense.localId)}
                    aria-label="Delete expense"
                    sx={{
                      color: 'error.main',
                      '&:focus-visible': { outline: '2px solid', outlineColor: 'error.main', outlineOffset: 2 },
                    }}
                  >
                    <Trash2 size={18} />
                  </IconButton>
                </Box>
              </Paper>
            ))}
          </Box>
        )}

        {/* Add Expense button */}
        <Button
          fullWidth
          variant="outlined"
          startIcon={<Plus size={18} />}
          onClick={() => addExpense()}
          sx={{
            textTransform: 'none',
            fontWeight: 700,
            borderRadius: 2,
            py: 1.25,
            mb: 2,
            borderStyle: 'dashed',
          }}
        >
          Add Expense
        </Button>

        {/* Total + actions */}
        <Paper
          sx={{
            p: 2,
            borderRadius: 2,
            position: 'sticky',
            bottom: 0,
            background: isDark ? theme.palette.background.paper : '#FFFFFF',
            border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : theme.palette.divider}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <Typography sx={{ fontWeight: 800, fontSize: '1.1rem', color: 'text.primary' }}>
            Total:{' '}
            <Box component="span" sx={{ color: 'primary.main' }}>
              ₹{total.toFixed(2)}
            </Box>
          </Typography>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<ClipboardCopy size={16} />}
              onClick={handleCopy}
              disabled={expenses.length === 0 && refills.length === 0}
              sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
            >
              Copy Summary 
            </Button>
            <Button
              size="small"
              variant="contained"
              startIcon={<Save size={16} />}
              onClick={handleSave}
              disabled={saveMutation.isPending || expenses.length === 0}
              sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
            >
              {saveMutation.isPending ? 'Saving...' : 'Save'}
            </Button>
          </Box>
        </Paper>
      </Box>

      {/* Clipboard fallback dialog */}
      <ClipboardFallbackDialog
        text={clipboardFallback}
        title="Copy Expenses"
        onClose={() => setClipboardFallback(null)}
        onCopied={() => {
          vibrate(haptics.success);
          setToast({ message: 'Expenses copied to clipboard!', type: 'success' });
          setClipboardFallback(null);
        }}
        onRetryFailed={() => setToast({ message: 'Copy failed \u2014 select text manually', type: 'error' })}
      />

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </Box>
  );
}
