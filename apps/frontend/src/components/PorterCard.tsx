import { useEffect, useState } from 'react';
import { Box, Button, Paper, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Truck, CheckCircle2 } from 'lucide-react';
import { getPorterCharge, savePorterCharge } from '../api/supplierPaymentApi';
import { vibrate, haptics } from '../theme/tokens';

interface PorterCardProps {
  date: string;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

/**
 * The porter paid to bring the day's supply. Millets Momo reimburses it by
 * taking it off what the shop owes, so it shows on the supplier statement.
 * Saving ₹0 clears it.
 */
export default function PorterCard({ date, onSaved, onError }: PorterCardProps) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['porter', date], queryFn: () => getPorterCharge(date) });
  const [value, setValue] = useState('');
  const [seededFor, setSeededFor] = useState<string | null>(null);

  useEffect(() => {
    if (data && seededFor !== date) {
      setValue(data.amount === null ? '' : String(data.amount));
      setSeededFor(date);
    }
  }, [data, date, seededFor]);

  const amount = value.trim() === '' ? 0 : Number(value);
  const isValid = Number.isFinite(amount) && amount >= 0 && amount <= 5000;
  const saved = data?.amount ?? null;
  const unchanged = (saved ?? 0) === amount;

  const mutation = useMutation({
    mutationFn: () => savePorterCharge(date, Math.round(amount * 100) / 100),
    onSuccess: (result) => {
      qc.setQueryData(['porter', date], result);
      qc.invalidateQueries({ queryKey: ['supplierReport'] });
      vibrate(haptics.success);
      onSaved(result.amount === null ? 'Porter charge cleared' : `Porter ₹${result.amount} saved`);
    },
    onError: () => onError('Failed to save porter charge'),
  });

  return (
    <Paper data-testid="porter-card" sx={{ mt: 2, p: 2, borderRadius: 2, border: 1, borderColor: saved !== null ? 'success.main' : 'divider' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Truck size={18} />
        <Typography sx={{ fontWeight: 700 }}>Porter</Typography>
        {saved !== null && (
          <Typography data-testid="porter-saved" sx={{ ml: 'auto', fontSize: '0.75rem', color: 'success.main', fontWeight: 700 }}>
            Saved ₹{saved}
          </Typography>
        )}
      </Box>
      <Typography sx={{ fontSize: '0.8rem', color: 'text.secondary', mb: 1.5 }}>
        Paid a porter to bring today{'’'}s supply? Enter the amount. Leave empty if none.
      </Typography>
      <TextField
        fullWidth
        size="small"
        label="Porter paid (₹)"
        type="number"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        error={!isValid}
        helperText={!isValid ? 'Enter an amount between ₹0 and ₹5,000' : undefined}
        inputProps={{ inputMode: 'decimal', min: 0, step: '1', 'data-testid': 'porter-input' }}
      />
      <Button
        fullWidth
        variant="outlined"
        disabled={!isValid || unchanged || mutation.isPending}
        onClick={() => mutation.mutate()}
        startIcon={<CheckCircle2 size={18} />}
        sx={{ mt: 1.5, textTransform: 'none', fontWeight: 700, borderRadius: 2, py: 1 }}
      >
        {mutation.isPending ? 'Saving...' : saved !== null ? 'Update Porter' : 'Save Porter'}
      </Button>
    </Paper>
  );
}
