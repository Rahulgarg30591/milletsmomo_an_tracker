import { Box, Paper, Typography, useTheme } from '@mui/material';
import { Bike, Store } from 'lucide-react';
import { ZOMATO_RED } from './OrderConfigPanel';

interface SourceSplitCardProps {
  totalOrders: number;
  totalRevenue: number;
  zomatoOrders: number;
  zomatoRevenue: number;
}

/** Admin: walk-in against Zomato for the selected dates — orders, sales and share of each. */
export default function SourceSplitCard({ totalOrders, totalRevenue, zomatoOrders, zomatoRevenue }: SourceSplitCardProps) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const rows = [
    { key: 'walk_in', label: 'Walk-in', icon: <Store size={16} />, color: theme.palette.primary.main, orders: totalOrders - zomatoOrders, revenue: totalRevenue - zomatoRevenue },
    { key: 'zomato', label: 'Zomato', icon: <Bike size={16} />, color: ZOMATO_RED, orders: zomatoOrders, revenue: zomatoRevenue },
  ];
  const share = (n: number) => (totalOrders > 0 ? Math.round((n / totalOrders) * 100) : 0);

  return (
    <Paper
      data-testid="source-split"
      sx={{
        borderRadius: 2,
        p: 1.5,
        mb: 2,
        background: isDark ? 'linear-gradient(135deg, #1E1E26 0%, #252530 100%)' : undefined,
        border: isDark ? '1px solid rgba(255,255,255,0.06)' : undefined,
      }}
    >
      <Typography sx={{ fontWeight: 700, fontSize: '0.9rem', mb: 1, color: 'text.primary' }}>Walk-in vs Zomato</Typography>
      {/* Share of orders as one bar. */}
      <Box sx={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', mb: 1.25, backgroundColor: 'action.hover' }}>
        {rows.map((r) => (
          <Box key={r.key} sx={{ width: `${share(r.orders)}%`, backgroundColor: r.color }} />
        ))}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        {rows.map((r) => (
          <Box key={r.key} data-testid={`source-${r.key}`}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: r.color }}>
              {r.icon}
              <Typography sx={{ fontWeight: 700, fontSize: '0.8rem' }}>{r.label}</Typography>
            </Box>
            <Typography sx={{ fontWeight: 800, fontSize: '1.05rem', color: 'text.primary' }}>
              {r.orders} {r.orders === 1 ? 'order' : 'orders'}
            </Typography>
            <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>
              ₹{Math.round(r.revenue * 100) / 100} · {share(r.orders)}%
            </Typography>
          </Box>
        ))}
      </Box>
    </Paper>
  );
}
