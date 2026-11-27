import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { transactionUrl, networks, shortWallet } from "@/lib/blockchain/networks";
import { formatUsdc } from "@/lib/invoices/money";
import { displayDate } from "@/lib/invoices/status";
import type { Payment } from "@/lib/payments/repository";

export function PaymentTable({ payments, related = false }: { payments: Payment[]; related?: boolean }) {
  return <div className="table-wrap"><table className="data-table payment-table" role="table">
    <thead><tr role="row">
      {!related && <th scope="col">Invoice</th>}<th scope="col">Transaction</th>
      <th scope="col">From</th><th scope="col">Confirmed</th><th scope="col" className="align-end">Amount</th>
    </tr></thead>
    <tbody>{payments.map((payment) => <tr role="row" key={payment.id}>
      {!related && <td role="cell"><Link className="text-link" href={"/invoices/" + payment.invoice_id}>{payment.invoice_number}</Link></td>}
      <td role="cell"><a className="text-link" href={transactionUrl(payment.chain_id, payment.transaction_hash)}
        target="_blank" rel="noreferrer" aria-label={"View transaction " + payment.transaction_hash + " on Basescan"}>
        {shortWallet(payment.transaction_hash)} <ArrowUpRight size={14} /></a></td>
      <td role="cell" className="table-date"><span>From </span>{shortWallet(payment.payer)}</td>
      <td role="cell" className="table-date"><span>Confirmed </span>{displayDate(payment.confirmed_at)}</td>
      <td role="cell" className="table-amount align-end"><strong className="amount-incoming">+{formatUsdc(payment.amount_atomic)}</strong> <small>{networks[payment.chain_id].currency}</small></td>
    </tr>)}</tbody>
  </table></div>;
}
