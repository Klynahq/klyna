import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminClient } from './admin.server';
import { getShopPlan } from './plans.server';

const shop = 'merchant.myshopify.com';
const identity = {
  data: {
    shop: { id: 'gid://shopify/Shop/123', myshopifyDomain: shop },
    app: { id: 'gid://shopify/App/380957425665' },
  },
};

function adminWithIdentity(value: unknown = identity): AdminClient {
  return { graphql: vi.fn(async () => Response.json(value)) };
}

describe('getShopPlan', () => {
  beforeEach(() => {
    vi.stubEnv('SHOPIFY_PARTNER_ID', '4980934');
    vi.stubEnv('SHOPIFY_PARTNER_API_ACCESS_TOKEN', 'test-token');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('grants paid access only from the active subscription', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ data: { activeSubscription: { items: [{ handle: 'pro' }] } } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const plan = await getShopPlan(adminWithIdentity(), shop);

    expect(plan.key).toBe('pro');
    expect(plan.canUseSuggestions).toBe(true);
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://partners.shopify.com/4980934/api/2026-10/graphql.json');
    expect(JSON.parse(String(options.body)).variables).toEqual({
      appId: identity.data.app.id,
      shopId: identity.data.shop.id,
    });
  });

  it('uses Starter when there is no active subscription', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { activeSubscription: null } })));

    expect((await getShopPlan(adminWithIdentity(), shop)).key).toBe('starter');
  });

  it('does not grant access when Shopify returns an unknown plan', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({ data: { activeSubscription: { items: [{ handle: 'mystery' }] } } }),
    ));

    await expect(getShopPlan(adminWithIdentity(), shop)).rejects.toThrow('unrecognized');
  });

  it('does not use an unverified plan when the Partner API fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));

    await expect(getShopPlan(adminWithIdentity(), shop)).rejects.toThrow('503');
  });

  it('rejects an identity from a different shop', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(getShopPlan(adminWithIdentity(), 'different.myshopify.com')).rejects.toThrow(
      'billing identity',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
