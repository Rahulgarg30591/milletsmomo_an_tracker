import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Box, IconButton, Typography, useTheme, Chip, Paper } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ArrowLeft, ChefHat, ShoppingCart, Save, CupSoda } from 'lucide-react';
import { getMenu } from '../api/menuApi';
import { getOrders, updateOrder } from '../api/ordersApi';
import { OrderDraftProvider, useOrderDraft } from '../context/OrderDraftContext';
import { trackPageView, trackNavigation } from '../utils/tracking';
import { calculateLineTotal, calculateOrderTotal, getMenuItem } from '../utils/pricing';
import { BEVERAGE_CATEGORY } from 'shared';
import { addFailedOrder } from '../utils/failedOrders';
import MenuGrid from '../components/MenuGrid';
import BeverageGrid from '../components/BeverageGrid';
import OrderConfigPanel, { OrderConfigPanelHandle } from '../components/OrderConfigPanel';
import SelectedItemsList from '../components/SelectedItemsList';
import TotalBar from '../components/TotalBar';
import Toast from '../components/Toast';
import { vibrate, haptics } from '../theme/tokens';
import type { MenuItem, Order, OrderItem } from '../types';


const CATEGORY_ICONS: Record<string, string> = {
  'Steam': '🍲',
  'Fry': '🍳',
  'Creamy': '🥘',
  'Creamy Fry': '🍤',
  'Nepalese Kothey': '🥟',
  'Pan Fried Gravy': '🍛',
  'Fried Peri Peri': '🌶️',
  [BEVERAGE_CATEGORY]: '🥤',
};

const CATEGORY_COLORS_LIGHT: Record<string, { bg: string; border: string; text: string }> = {
  'Steam': { bg: '#E8F5EE', border: '#1B6B3A', text: '#1B6B3A' },
  'Fry': { bg: '#FEF3C7', border: '#D97706', text: '#B45309' },
  'Creamy': { bg: '#F3E8FF', border: '#7C3AED', text: '#6B21A8' },
  'Creamy Fry': { bg: '#FCE7F3', border: '#DB2777', text: '#9D174D' },
  'Nepalese Kothey': { bg: '#ECFDF5', border: '#059669', text: '#047857' },
  'Pan Fried Gravy': { bg: '#EFF6FF', border: '#2563EB', text: '#1D4ED8' },
  'Fried Peri Peri': { bg: '#FEE2E2', border: '#DC2626', text: '#B91C1C' },
  [BEVERAGE_CATEGORY]: { bg: '#EFF6FF', border: '#2563EB', text: '#1D4ED8' },
};

const CATEGORY_COLORS_DARK: Record<string, { bg: string; border: string; text: string }> = {
  'Steam': { bg: '#1A2E20', border: '#2D8A4E', text: '#4ADE80' },
  'Fry': { bg: '#3D2E1A', border: '#D97706', text: '#FBBF24' },
  'Creamy': { bg: '#2E1A4A', border: '#7C3AED', text: '#C4A8E8' },
  'Creamy Fry': { bg: '#3D1A2E', border: '#DB2777', text: '#E8A8C8' },
  'Nepalese Kothey': { bg: '#1A3D2A', border: '#2D8A4E', text: '#8CE8B4' },
  'Pan Fried Gravy': { bg: '#1A2E4A', border: '#2563EB', text: '#8CB4E8' },
  'Fried Peri Peri': { bg: '#3D1A1A', border: '#DC2626', text: '#FCA5A5' },
  [BEVERAGE_CATEGORY]: { bg: '#16233D', border: '#2563EB', text: '#93C5FD' },
};

function EditOrderContent() {
  const { date, orderId } = useParams<{ date: string; orderId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { draft, clearDraft, getItemList, setValidationErrors, loadFromOrder } = useOrderDraft();
  const configPanelRef = useRef<OrderConfigPanelHandle>(null);
  const failedContextRef = useRef<{
    payload?: Record<string, unknown>;
    summary?: string;
    totalAmount?: number;
  }>({});
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const CATEGORY_COLORS = isDark ? CATEGORY_COLORS_DARK : CATEGORY_COLORS_LIGHT;

  const { data: menuData } = useQuery({
    queryKey: ['menu'],
    queryFn: getMenu,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const { data: ordersData } = useQuery({
    queryKey: ['orders', date],
    queryFn: () => getOrders(date!),
  });

  const existingOrder = useMemo(() => {
    if (!ordersData?.orders || !orderId) return null;
    return ordersData.orders.find((o: Order) => o.id === Number(orderId)) || null;
  }, [ordersData, orderId]);

  useEffect(() => {
    if (existingOrder && draft.items.size === 0 && !draft.orderType) {
      loadFromOrder({
        orderType: existingOrder.orderType,
        paymentMethod: existingOrder.paymentMethod,
        source: existingOrder.source,
        zomatoRef: existingOrder.zomatoRef,
        cashAmount: existingOrder.cashAmount,
        upiAmount: existingOrder.upiAmount,
        comment: existingOrder.comment,
        items: existingOrder.items.map((i: OrderItem) => ({
          menuItemId: i.menuItemId,
          quantity: i.quantity,
          isHalf: i.isHalf,
        })),
      });
    }
  }, [existingOrder, draft.items.size, draft.orderType, loadFromOrder]);

  const groupedItems = useMemo(() => {
    if (!menuData?.items) return [];
    const groups = new Map<string, MenuItem[]>();
    menuData.items.forEach((item: MenuItem) => {
      if (item.isBeverage) return;
      const prep = item.preparation || 'Other';
      if (!groups.has(prep)) groups.set(prep, []);
      groups.get(prep)!.push(item);
    });
    return Array.from(groups.entries());
  }, [menuData]);

  const beverageItems = useMemo(
    () => ((menuData?.items || []) as MenuItem[]).filter((item) => item.isBeverage),
    [menuData],
  );

  // Counted separately: a drink is not a momo, so it must not inflate the
  // momo tally shown in the header.
  const { momoCount, drinkCount } = useMemo(() => {
    let momos = 0;
    let drinks = 0;
    draft.items.forEach((item, menuItemId) => {
      if (getMenuItem(menuItemId)?.isBeverage) {
        drinks += item.quantity;
      } else {
        momos += item.quantity;
      }
    });
    return { momoCount: momos, drinkCount: drinks };
  }, [draft.items]);

  useEffect(() => {
    trackPageView('edit_order', `Opened edit order page for order ${orderId} on ${date}`);
    window.scrollTo(0, 0);
  }, [date, orderId]);

  const updateMutation = useMutation({
    mutationFn: (vars: { id: number; data: any }) => updateOrder(vars.id, vars.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['orders', date] });
    },
    onError: () => {
      // Same reasoning as NewOrderPage: the draft is gone and the day view is
      // already open, so keep the rejected edit recoverable.
      const { payload, summary, totalAmount } = failedContextRef.current;
      if (payload) {
        addFailedOrder({
          kind: 'update',
          orderId: Number(orderId),
          orderDate: date!,
          totalAmount: totalAmount ?? 0,
          summary: summary ?? '',
          payload,
        });
      }
      queryClient.invalidateQueries({ queryKey: ['orders', date] });
      vibrate(haptics.error);
      window.dispatchEvent(new CustomEvent('order-error', { detail: { message: 'Changes not saved — see the alert on this page' } }));
    },
  });

  // The page navigates away before the request finishes, so a quick second
  // tap could otherwise send the order twice.
  const submittedRef = useRef(false);

  const handleSubmit = () => {
    const items = getItemList();
    if (items.length === 0 || submittedRef.current) return;

    const errors = {
      type: !draft.orderType,
      payment: !draft.paymentMethod,
    };

    if (errors.type || errors.payment) {
      setValidationErrors(errors);
      vibrate(haptics.error);
      const firstError = errors.type ? 'type' : 'payment';
      configPanelRef.current?.scrollToError(firstError);
      return;
    }

    submittedRef.current = true;
    const totalAmount = calculateOrderTotal(items);

    const optimisticItems: OrderItem[] = items.map((i) => {
      const { unitPrice, lineTotal } = calculateLineTotal(i.menuItemId, i.quantity, i.isHalf, i.isCustom);
      const menuItem = getMenuItem(i.menuItemId);
      return {
        menuItemId: i.menuItemId,
        itemName: menuItem?.displayName || '',
        quantity: i.quantity,
        isHalf: i.isHalf,
        unitPrice,
        lineTotal,
      };
    });

    const optimisticOrder: Order = {
      id: Number(orderId),
      orderDate: date!,
      timeLabel: existingOrder?.timeLabel || '',
      orderType: draft.orderType!,
      paymentMethod: draft.paymentMethod!,
      isCompleted: false,
      totalAmount,
      cashAmount: draft.paymentMethod === 'cash' ? totalAmount : draft.paymentMethod === 'split' ? draft.cashAmount : 0,
      upiAmount: draft.paymentMethod === 'upi' ? totalAmount : draft.paymentMethod === 'split' ? draft.upiAmount : 0,
      comment: draft.comment,
      source: draft.source,
      zomatoRef: draft.source === 'zomato' ? draft.zomatoRef.trim() || null : null,
      items: optimisticItems,
    };

    const payload: any = {
      orderType: draft.orderType,
      paymentMethod: draft.paymentMethod,
      source: draft.source,
      zomatoRef: draft.source === 'zomato' ? draft.zomatoRef.trim() || null : null,
      comment: draft.comment,
      items: items.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity, isHalf: i.isHalf })),
    };

    if (draft.paymentMethod === 'split') {
      payload.cashAmount = draft.cashAmount;
      payload.upiAmount = draft.upiAmount;
    }

    queryClient.setQueryData(['orders', date], (old: any) => {
      if (!old?.orders) return old;
      return {
        ...old,
        orders: old.orders.map((o: Order) => (o.id === Number(orderId) ? optimisticOrder : o)),
      };
    });

    failedContextRef.current = {
      payload,
      totalAmount,
      summary: optimisticItems.map((i) => `${i.quantity}x ${i.itemName}`).join(', '),
    };

    clearDraft();
    vibrate(haptics.success);
    trackNavigation('edit_order', `day/${date}`, { reason: 'order_updated', orderId });
    sessionStorage.setItem('scrollToOrderId', String(orderId));
    navigate(`/day/${date}`);

    updateMutation.mutate({ id: Number(orderId), data: payload });
  };

  if (!existingOrder && ordersData) {
    return (
      <Box sx={{ minHeight: 'calc(100vh - 56px)', backgroundColor: 'background.default', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Box sx={{ textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, fontSize: '1.1rem', color: 'text.primary', mb: 1 }}>
            Order not found
          </Typography>
          <Typography sx={{ color: 'text.secondary', fontSize: '0.85rem', mb: 2 }}>
            This order may have been deleted or completed.
          </Typography>
          <IconButton onClick={() => navigate(`/day/${date}`)} sx={{ color: 'text.secondary' }}>
            <ArrowLeft size={18} />
          </IconButton>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ minHeight: 'calc(100vh - 56px)', backgroundColor: 'background.default', pb: { xs: 14, md: 12 }, pt: 0.25 }}>
      <Box sx={{ maxWidth: { xs: '100%', md: 720 }, mx: 'auto', px: { xs: 0.75, md: 2 }, py: { xs: 0.75, md: 1.5 } }}>
        {/* Header */}
        <Box sx={{ display: 'flex', alignItems: 'center', mb: { xs: 1, md: 2 }, gap: { xs: 0.5, md: 1 } }}>
          <IconButton
            onClick={() => {
              clearDraft();
              navigate(`/day/${date}`);
            }}
            sx={{ color: 'text.secondary', p: { xs: 0.5, md: 0.75 }, mr: { xs: 0.25, md: 0.5 } }}
            aria-label="Go back"
          >
            <ArrowLeft size={18} />
          </IconButton>
          <Box sx={{ flex: 1 }}>
            <Typography
              sx={{
                fontWeight: 800,
                fontSize: { xs: '1rem', md: '1.25rem' },
                color: 'text.primary',
                letterSpacing: '-0.3px',
                display: 'flex',
                alignItems: 'center',
                gap: { xs: 0.5, md: 0.75 },
              }}
            >
              <ChefHat size={18} color={theme.palette.primary.main} />
              Edit Order
            </Typography>
            <Typography sx={{ fontSize: { xs: '0.7rem', md: '0.8rem' }, color: 'text.secondary', mt: 0.125 }}>
              {date ? new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' }) : ''}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
            {momoCount > 0 && (
              <Chip
                icon={<ShoppingCart size={12} />}
                label={`${momoCount} momo${momoCount > 1 ? 's' : ''}`}
                color="primary"
                size="small"
                sx={{ fontWeight: 700, fontSize: { xs: '0.65rem', md: '0.75rem' }, height: { xs: 22, md: 26 } }}
              />
            )}
            {drinkCount > 0 && (
              <Chip
                icon={<CupSoda size={12} />}
                label={`${drinkCount} drink${drinkCount > 1 ? 's' : ''}`}
                color="info"
                size="small"
                sx={{ fontWeight: 700, fontSize: { xs: '0.65rem', md: '0.75rem' }, height: { xs: 22, md: 26 } }}
              />
            )}
          </Box>
        </Box>

        {/* Menu Grid by Category */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: { xs: 0.75, md: 1.5 } }}>
          {groupedItems.map(([preparation, items], categoryIndex) => {
            const colors = CATEGORY_COLORS[preparation] || { bg: isDark ? '#2A2A32' : '#F3F4F6', border: isDark ? '#9CA3AF' : '#9CA3AF', text: isDark ? '#9CA3AF' : '#4B5563' };
            return (
              <Box key={preparation}>
                <Paper
                  elevation={0}
                  sx={{
                    p: { xs: 1, md: 1.5 },
                    borderRadius: { xs: 0.75, md: 1 },
                    border: { xs: 1, md: 1.5 },
                    borderColor: colors.border,
                    backgroundColor: colors.bg,
                    mb: { xs: 0.5, md: 1 },
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.75, md: 1 }, mb: { xs: 0.75, md: 1 } }}>
                    <Typography sx={{ fontSize: { xs: '1rem', md: '1.2rem' }, lineHeight: 1 }}>{CATEGORY_ICONS[preparation] || '🍽️'}</Typography>
                    <Typography
                      sx={{
                        fontWeight: 800,
                        fontSize: { xs: '0.8rem', md: '1rem' },
                        color: colors.text,
                        letterSpacing: '-0.2px',
                        textTransform: 'uppercase',
                        lineHeight: 1,
                      }}
                    >
                      {preparation}
                    </Typography>
                  </Box>
                  <MenuGrid items={items} categoryIndex={categoryIndex} />
                </Paper>
              </Box>
            );
          })}

          {/* Beverages */}
          {beverageItems.length > 0 && (
            <Paper
              elevation={0}
              sx={{
                p: { xs: 1, md: 1.5 },
                borderRadius: { xs: 0.75, md: 1 },
                border: { xs: 1, md: 1.5 },
                borderColor: CATEGORY_COLORS[BEVERAGE_CATEGORY].border,
                backgroundColor: CATEGORY_COLORS[BEVERAGE_CATEGORY].bg,
                mb: { xs: 0.5, md: 1 },
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.75, md: 1 }, mb: { xs: 0.75, md: 1 } }}>
                <Typography sx={{ fontSize: { xs: '1rem', md: '1.2rem' }, lineHeight: 1 }}>
                  {CATEGORY_ICONS[BEVERAGE_CATEGORY]}
                </Typography>
                <Typography
                  sx={{
                    fontWeight: 800,
                    fontSize: { xs: '0.8rem', md: '1rem' },
                    color: CATEGORY_COLORS[BEVERAGE_CATEGORY].text,
                    letterSpacing: '-0.2px',
                    textTransform: 'uppercase',
                    lineHeight: 1,
                  }}
                >
                  {BEVERAGE_CATEGORY}
                </Typography>
              </Box>
              <BeverageGrid items={beverageItems} />
            </Paper>
          )}
        </Box>

        {/* Order Config */}
        <Box sx={{ mt: { xs: 1.5, md: 2.5 }, mb: { xs: 1, md: 1.5 } }}>
          <OrderConfigPanel ref={configPanelRef} />
        </Box>

        {/* Selected Items Summary */}
        <SelectedItemsList />
      </Box>

      <TotalBar onSubmit={handleSubmit} submitLabel="Update Order" submitIcon={<Save size={18} />} />

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </Box>
  );
}

export default function EditOrderPage() {
  return (
    <OrderDraftProvider>
      <EditOrderContent />
    </OrderDraftProvider>
  );
}
