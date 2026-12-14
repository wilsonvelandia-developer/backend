/**
 * Payment Gateway Manager.
 * Factory + Strategy pattern — resolves the correct adapter based on configuration.
 * The admin configures which provider is active from the dashboard.
 */
import { Pool } from 'pg';
import type { PaymentGatewayAdapter, CheckoutRequest, CheckoutResponse, TransactionStatus, WebhookValidationResult } from './gateway.interface.js';
import { WompiAdapter } from './adapters/wompi.adapter.js';
import { EPaycoAdapter } from './adapters/epayco.adapter.js';
import { MercadoPagoAdapter } from './adapters/mercadopago.adapter.js';
import { BoldAdapter } from './adapters/bold.adapter.js';
import { PayUAdapter } from './adapters/payu.adapter.js';
import { StripeAdapter } from './adapters/stripe.adapter.js';

export type ProviderName = 'wompi' | 'epayco' | 'mercadopago' | 'bold' | 'payu' | 'stripe';

export interface GatewayManagerConfig {
  defaultProvider: ProviderName;
  providers: Partial<Record<ProviderName, Record<string, string | boolean>>>;
}

export class PaymentGatewayManager {
  private readonly adapters = new Map<string, PaymentGatewayAdapter>();
  private defaultProvider: ProviderName;
  private readonly pool: Pool;

  constructor(pool: Pool, config: GatewayManagerConfig) {
    this.pool = pool;
    this.defaultProvider = config.defaultProvider;
    this.initializeAdapters(config.providers);
  }

  private initializeAdapters(providers: Partial<Record<ProviderName, Record<string, string | boolean>>>): void {
    if (providers.wompi) {
      this.adapters.set('wompi', new WompiAdapter({
        publicKey: providers.wompi['publicKey'] as string ?? '',
        privateKey: providers.wompi['privateKey'] as string ?? '',
        integritySecret: providers.wompi['integritySecret'] as string ?? '',
        eventsSecret: providers.wompi['eventsSecret'] as string ?? '',
        isSandbox: (providers.wompi['isSandbox'] ?? true) as boolean,
      }));
    }

    if (providers.epayco) {
      this.adapters.set('epayco', new EPaycoAdapter({
        publicKey: providers.epayco['publicKey'] as string ?? '',
        privateKey: providers.epayco['privateKey'] as string ?? '',
        customerId: providers.epayco['customerId'] as string ?? '',
        secretKey: providers.epayco['secretKey'] as string ?? '',
        isSandbox: (providers.epayco['isSandbox'] ?? true) as boolean,
      }));
    }

    if (providers.mercadopago) {
      this.adapters.set('mercadopago', new MercadoPagoAdapter({
        accessToken: providers.mercadopago['accessToken'] as string ?? '',
        publicKey: providers.mercadopago['publicKey'] as string ?? '',
        webhookSecret: providers.mercadopago['webhookSecret'] as string ?? '',
        isSandbox: (providers.mercadopago['isSandbox'] ?? true) as boolean,
      }));
    }

    if (providers.bold) {
      this.adapters.set('bold', new BoldAdapter({
        apiKey: providers.bold['apiKey'] as string ?? '',
        secretKey: providers.bold['secretKey'] as string ?? '',
        isSandbox: (providers.bold['isSandbox'] ?? true) as boolean,
      }));
    }

    if (providers.payu) {
      this.adapters.set('payu', new PayUAdapter({
        merchantId: providers.payu['merchantId'] as string ?? '',
        accountId: providers.payu['accountId'] as string ?? '',
        apiKey: providers.payu['apiKey'] as string ?? '',
        apiLogin: providers.payu['apiLogin'] as string ?? '',
        isSandbox: (providers.payu['isSandbox'] ?? true) as boolean,
      }));
    }

    if (providers.stripe) {
      this.adapters.set('stripe', new StripeAdapter({
        secretKey: providers.stripe['secretKey'] as string ?? '',
        publishableKey: providers.stripe['publishableKey'] as string ?? '',
        webhookSecret: providers.stripe['webhookSecret'] as string ?? '',
        isSandbox: (providers.stripe['isSandbox'] ?? true) as boolean,
      }));
    }
  }

  /** Gets the active adapter (default or specified). */
  getAdapter(provider?: ProviderName): PaymentGatewayAdapter {
    const name = provider ?? this.defaultProvider;
    const adapter = this.adapters.get(name);
    if (!adapter) throw new Error(`Payment provider "${name}" not configured`);
    return adapter;
  }

  /** Lists all available (configured) providers. */
  getAvailableProviders(): Array<{ name: string; label: string }> {
    const labels: Record<string, string> = {
      wompi: 'Wompi (PSE, Tarjetas, Nequi)',
      epayco: 'ePayco (PSE, Efecty, Baloto, Nequi, Daviplata)',
      mercadopago: 'MercadoPago (PSE, Tarjetas, Cuotas)',
      bold: 'Bold (Tarjetas, Nequi, Daviplata, PSE)',
      payu: 'PayU Latam (PSE, Efecty, Multi-país)',
      stripe: 'Stripe (Tarjetas internacionales, USD)',
    };
    return [...this.adapters.keys()].map((name) => ({ name, label: labels[name] ?? name }));
  }

  /** Creates a checkout and records the transaction in DB. */
  async createCheckout(request: CheckoutRequest & { userId: string; tournamentId?: string; concept: string }, provider?: ProviderName): Promise<CheckoutResponse> {
    const adapter = this.getAdapter(provider);
    const checkout = await adapter.createCheckout(request);

    // Record in DB
    await this.pool.query(
      `INSERT INTO wompi_transactions (reference, user_id, tournament_id, concept, description, amount_in_cents, currency, customer_email, redirect_url, metadata, ip_address, payment_method_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (reference) DO NOTHING`,
      [checkout.reference, request.userId, request.tournamentId ?? null, request.concept,
       request.description ?? null, request.amountInCents, request.currency, request.customerEmail,
       request.redirectUrl ?? null, JSON.stringify({ provider: adapter.providerName, ...request.metadata }),
       null, adapter.providerName],
    );

    return checkout;
  }

  /** Checks and updates transaction status. */
  async checkAndUpdateStatus(reference: string, provider?: ProviderName): Promise<TransactionStatus> {
    const adapter = this.getAdapter(provider);
    const status = await adapter.getTransactionStatus(reference);

    // Update in DB
    await this.pool.query(
      `UPDATE wompi_transactions SET wompi_status = $1, status = $1, wompi_transaction_id = $2, payment_method_type = COALESCE($3, payment_method_type), updated_at = NOW()
       WHERE reference = $4`,
      [status.status, status.providerTransactionId ?? null, status.paymentMethod ?? null, reference],
    );

    return status;
  }

  /** Validates a webhook from any provider and processes the confirmation. */
  async handleWebhook(provider: ProviderName, headers: Record<string, string>, body: unknown): Promise<WebhookValidationResult> {
    const adapter = this.getAdapter(provider);
    const result = await adapter.validateWebhook(headers, body);

    if (result.isValid && result.reference && result.status) {
      await this.pool.query(
        `UPDATE wompi_transactions SET wompi_status = $1, status = $1, wompi_transaction_id = $2, updated_at = NOW(), confirmed_at = CASE WHEN $1 = 'APPROVED' THEN NOW() ELSE confirmed_at END
         WHERE reference = $3`,
        [result.status, result.transactionId ?? null, result.reference],
      );

      // Process business logic for approved payments
      if (result.status === 'APPROVED' && result.reference) {
        await this.processApprovedPayment(result.reference);
      }
    }

    return result;
  }

  private async processApprovedPayment(reference: string): Promise<void> {
    if (reference.startsWith('ENROLL-')) {
      const parts = reference.split('-');
      const paymentId = parts.slice(1, -1).join('-');
      await this.pool.query(`UPDATE payments SET status = 'confirmed', payment_date = NOW() WHERE id = $1`, [paymentId]);
    }
    if (reference.startsWith('SHOP-')) {
      const orderId = reference.replace('SHOP-', '').split('-')[0];
      await this.pool.query(`UPDATE shop_orders SET status = 'paid' WHERE id = $1`, [orderId]);
    }
    if (reference.startsWith('SUB-')) {
      const userId = reference.replace('SUB-', '').split('-')[0];
      await this.pool.query(`UPDATE users SET subscription_expires_at = GREATEST(subscription_expires_at, NOW()) + INTERVAL '30 days' WHERE id = $1`, [userId]);
    }

    // Auto-generate invoice/receipt
    try {
      const txResult = await this.pool.query(
        `SELECT wt.*, u.name AS user_name, u.email AS user_email, u.document_number AS user_doc
         FROM wompi_transactions wt LEFT JOIN users u ON u.id = wt.user_id WHERE wt.reference = $1`, [reference],
      );
      const tx = txResult.rows[0] as Record<string, unknown> | undefined;
      if (tx) {
        // Import dynamically to avoid circular deps — the invoice service is instantiated in server-unified
        const { InvoiceService } = await import('../invoicing/invoice.service.js');
        const cfgResult = await this.pool.query(`SELECT * FROM invoice_config LIMIT 1`);
        const cfg = cfgResult.rows[0] as Record<string, unknown> | undefined;
        if (cfg && cfg['auto_invoice_on_payment']) {
          const svc = new InvoiceService(this.pool, {
            provider: (cfg['provider'] as string ?? 'none') as 'none',
            companyNit: cfg['company_nit'] as string ?? '', companyName: cfg['company_name'] as string ?? '',
            companyAddress: cfg['company_address'] as string ?? '', companyCity: cfg['company_city'] as string ?? '',
            companyPhone: cfg['company_phone'] as string ?? '', companyEmail: cfg['company_email'] as string ?? '',
            invoicePrefix: cfg['invoice_prefix'] as string ?? 'FE', resolutionNumber: cfg['resolution_number'] as string ?? '',
            resolutionDate: cfg['resolution_date'] as string ?? '', rangeFrom: cfg['range_from'] as number ?? 1,
            rangeTo: cfg['range_to'] as number ?? 99999, autoInvoiceOnPayment: true,
          });
          await svc.onPaymentConfirmed({
            reference, amountInCents: tx['amount_in_cents'] as number,
            customerEmail: (tx['user_email'] ?? tx['customer_email']) as string,
            customerName: tx['user_name'] as string, customerDocNumber: tx['user_doc'] as string,
            concept: tx['concept'] as string ?? 'Pago', description: tx['description'] as string,
            userId: tx['user_id'] as string,
          });
        }
      }
    } catch { /* Invoice generation is best-effort, don't block payment */ }
  }

  /** Sets the default provider at runtime. */
  setDefaultProvider(provider: ProviderName): void {
    if (!this.adapters.has(provider)) throw new Error(`Provider "${provider}" not configured`);
    this.defaultProvider = provider;
  }
}
