'use client';
import { Printer } from 'lucide-react';
import { fmtDateTime, fmtNum, fmtQty, titleCase } from '@/lib/format';
import { Button, Modal } from '@/components/ui';

/** 80mm thermal-style receipt. Works for a freshly created sale (POST response) or a fetched one (GET /sales/:id). */
export default function Receipt({ sale, customerName, open, onClose, onNew }) {
  if (!sale) return null;
  const pay = sale.payment || sale.payments?.[0];
  const paid = sale.paidAmount ?? pay?.amount ?? 0;
  const due = Math.max(0, sale.total - paid);
  return (
    <Modal open={open} onClose={onClose} title="Receipt" size="sm"
      footer={<>
        {onNew && <Button variant="outline" onClick={onNew}>New sale</Button>}
        <Button onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button>
      </>}>
      <div id="receipt" className="mx-auto w-full max-w-[300px] text-xs leading-5 text-ink">
        <div className="text-center">
          <div className="text-base font-extrabold">Superstore</div>
          {sale.isTaxInvoice && <div className="font-semibold">TAX INVOICE</div>}
        </div>
        <div className="mt-2 border-y border-dashed border-ink-3 py-1.5">
          <div className="flex justify-between"><span>Invoice</span><b>{sale.invoiceNo}</b></div>
          <div className="flex justify-between"><span>Date</span><span>{fmtDateTime(sale.saleDate || sale.createdAt)}</span></div>
          <div className="flex justify-between"><span>Customer</span><span>{sale.billTo?.name || customerName || sale.customerName || 'Walk-in'}</span></div>
          {sale.billTo?.ntn && <div className="flex justify-between"><span>NTN</span><span>{sale.billTo.ntn}</span></div>}
        </div>
        <table className="my-2 w-full">
          <thead><tr className="text-left"><th>Item</th><th className="text-right">Qty</th><th className="text-right">Amount</th></tr></thead>
          <tbody>
            {sale.items?.map((i) => (
              <tr key={i.id} className="align-top">
                <td className="pr-1">{i.productName}<div className="text-[10px] text-ink-3">{i.unitLabel} @ {fmtNum(i.unitPrice)}{i.lineDiscount ? ` − ${fmtNum(i.lineDiscount)}` : ''}</div></td>
                <td className="text-right">{fmtQty(i.qty)}</td>
                <td className="text-right">{fmtNum(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="border-t border-dashed border-ink-3 pt-1.5">
          {sale.subtotal !== undefined && <div className="flex justify-between"><span>Subtotal</span><span>{fmtNum(sale.subtotal)}</span></div>}
          {sale.discount > 0 && <div className="flex justify-between"><span>Discount</span><span>−{fmtNum(sale.discount)}</span></div>}
          <div className="flex justify-between text-sm font-extrabold"><span>Total</span><span>Rs {fmtNum(sale.total)}</span></div>
          <div className="flex justify-between"><span>Paid{pay?.method ? ` (${titleCase(pay.method)})` : ''}</span><span>{fmtNum(paid)}</span></div>
          {due > 0 && <div className="flex justify-between font-bold"><span>Balance due</span><span>{fmtNum(due)}</span></div>}
        </div>
        <p className="mt-3 text-center text-[10px] text-ink-3">Thank you for shopping with us</p>
      </div>
    </Modal>
  );
}
