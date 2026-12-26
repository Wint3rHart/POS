'use client';
import { Printer } from 'lucide-react';
import { fmtDate, fmtNum, fmtQty, titleCase } from '@/lib/format';
import { useAuth } from '@/lib/auth';
import { SHOP } from '@/lib/shop';
import { Button, Modal } from '@/components/ui';
import Barcode from './Barcode';

const pad = (n) => String(n).padStart(2, '0');
const dmy = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const hm = (d) => `${pad(d.getHours() % 12 || 12)}:${pad(d.getMinutes())}${d.getHours() < 12 ? 'AM' : 'PM'}`;

/** Narrow (80mm) supermarket-roll receipt: Urdu/English header, boxed item table, totals, barcode. */
export default function Receipt({ sale, customerName, open, onClose, onNew }) {
  const { user } = useAuth();
  if (!sale) return null;
  const pay = sale.payment || sale.payments?.[0];
  const isVoid = sale.status === 'void';
  const received = (sale.payments || []).reduce((t, p) => t + Number(p.allocatedAmount || 0), 0);
  const paid = isVoid ? received : (sale.paidAmount ?? pay?.amount ?? 0);
  const due = Math.max(0, sale.total - paid);
  const keptOnAccount = isVoid && sale.customerId && (sale.payments || []).some((p) => p.status === 'active');
  const when = new Date(sale.saleDate || sale.createdAt || Date.now());
  const cashier = sale.cashierName || user?.fullName || user?.username || '';
  const cust = sale.billTo?.name || customerName || sale.customerName;
  const items = sale.items || [];
  const grossAmt = items.reduce((t, i) => t + Number(i.qty || 0) * Number(i.unitPrice || 0), 0);
  const lineDiscTotal = items.reduce((t, i) => t + Number(i.lineDiscount || 0), 0);
  const totalSaved = Math.max(0, grossAmt - Number(sale.total || 0));
  const hasDiscount = totalSaved > 0.004;

  return (
    <Modal open={open} onClose={onClose} title="Receipt" size="sm"
      footer={<>
        {onNew && <Button variant="outline" onClick={onNew}>New sale</Button>}
        <Button onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button>
      </>}>
      <div id="receipt" className="print-root mx-auto w-full max-w-[302px] bg-white text-[11px] leading-[1.35] text-black">
        {/* header */}
        <div className="text-center">
          <div className="urdu text-[26px] font-extrabold leading-tight">{SHOP.nameUrdu}</div>
          {SHOP.nameEnglish && <div className="text-[13px] font-extrabold">{SHOP.nameEnglish}</div>}
          {SHOP.addressUrdu && <div className="urdu text-[13px]">{SHOP.addressUrdu}</div>}
          {SHOP.phones?.length > 0 && <div className="text-[10px] font-semibold">{SHOP.phones.join(', ')}</div>}
          {SHOP.tagline && <div className="urdu mt-0.5 text-[12px]">{SHOP.tagline}</div>}
          {sale.isTaxInvoice && <div className="mt-0.5 font-bold">TAX INVOICE</div>}
          {isVoid && <div className="my-1 border-2 border-black py-0.5 text-[14px] font-extrabold tracking-[0.25em]">VOIDED</div>}
        </div>

        {/* date / cashier / serial */}
        <div className="mt-2 flex justify-between text-[11px]">
          <div><div>Date: {dmy(when)}</div><div>Time: {hm(when)}</div></div>
          <div className="text-right"><div>Cashier: {cashier}</div><div>Sr. {sale.invoiceNo}</div></div>
        </div>
        {cust && <div className="mt-0.5">Customer: <b>{cust}</b>{sale.billTo?.ntn ? ` · NTN ${sale.billTo.ntn}` : ''}</div>}

        {/* items */}
        <table className="rc-table mt-1 w-full border-collapse border border-black text-[11px]">
          <thead>
            <tr>
              <th className="rc-num">Total<br /><span className="urdu">ٹوٹل</span></th>
              <th className="rc-num">Price<br /><span className="urdu">قیمت</span></th>
              <th className="rc-num">Qty<br /><span className="urdu">تعداد</span></th>
              <th className="text-right">Item<br /><span className="urdu">تفصیل سامان</span></th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="align-top">
                <td className="rc-num">{Number(i.lineDiscount) > 0 ? <div className="text-[9px] line-through">{fmtNum(Number(i.qty) * Number(i.unitPrice))}</div> : null}{fmtNum(i.lineTotal)}</td>
                <td className="rc-num">{fmtNum(i.unitPrice)}{Number(i.lineDiscount) > 0 ? <div className="text-[9px]">Disc −{fmtNum(i.lineDiscount)}</div> : null}</td>
                <td className="rc-num">{fmtQty(i.qty)}</td>
                <td className="text-right"><span className="urdu">{i.productName}</span>{i.unitLabel ? <div className="text-[9px]">{i.unitLabel}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* totals + item count */}
        <div className="mt-1 flex items-stretch gap-1">
          <div className="flex-1 border border-black">
            {hasDiscount && <div className="rc-row"><span>Gross Amount</span><span>{fmtNum(grossAmt)}</span></div>}
            {lineDiscTotal > 0 && <div className="rc-row"><span>Item Discounts</span><span>−{fmtNum(lineDiscTotal)}</span></div>}
            {sale.discount > 0 && <div className="rc-row"><span>Bill Discount</span><span>−{fmtNum(sale.discount)}</span></div>}
            <div className="rc-row text-[15px] font-extrabold"><span>Total <span className="urdu text-[11px] font-bold">ٹوٹل</span></span><span>{fmtNum(sale.total)}</span></div>
            <div className="rc-row border-t border-black"><span>{isVoid ? 'Received (void)' : 'Received'}{pay?.method ? ` (${titleCase(pay.method)})` : ''} <span className="urdu">وصول</span></span><span className={isVoid ? 'line-through' : ''}>{fmtNum(paid)}</span></div>
            {!isVoid && <div className="rc-row border-t border-black font-bold"><span>Balance <span className="urdu">بقایا</span></span><span>{fmtNum(due)}</span></div>}
          </div>
          <div className="w-[26%] border border-black p-1 text-center">
            <div className="urdu text-[11px]">کل تعداد</div>
            <div className="text-[16px] font-extrabold">{items.length}</div>
          </div>
        </div>

        {hasDiscount && !isVoid && <div className="mt-1 border border-dashed border-black py-0.5 text-center font-bold">You saved <span className="urdu">آپ کی بچت</span>: Rs {fmtNum(totalSaved)}</div>}

        {due > 0 && sale.dueDate && !isVoid && <div className="mt-1 flex justify-between font-bold"><span>Pay by</span><span>{fmtDate(sale.dueDate)}</span></div>}
        {isVoid && (sale.payments || []).map((p) => (
          <div key={p.id} className="mt-0.5 flex justify-between text-[10px]"><span>Receipt {p.receiptNo}</span><b>{p.status === 'void' ? 'VOIDED' : 'kept on customer account'}</b></div>
        ))}
        {isVoid && <div className="mt-1 text-center font-bold">This sale is void and is not payable.{sale.voidReason ? ` Reason: ${sale.voidReason}` : ''}{keptOnAccount ? ' The payment taken stays on the customer account as an advance.' : ''}</div>}

        {/* footer */}
        <div className="urdu mt-2 text-center text-[13px]">{SHOP.thanksUrdu}</div>
        <div className="mt-2 px-2"><Barcode value={sale.invoiceNo} height={38} /></div>
        {SHOP.footerNote && <div className="mt-1 text-center text-[10px]">{SHOP.footerNote}</div>}
      </div>
    </Modal>
  );
}
