import type { AdminClient } from './admin.server';

export type PlanKey = 'starter' | 'growth' | 'pro';

export interface PlanAccess {
  key: PlanKey;
  label: string;
  rawHandle: string | null;
  paid: boolean;
  maxBundles: number;
  maxVolumeProducts: number;
  canUseVolume: boolean;
  canUseSuggestions: boolean;
}

const PLAN_LIMITS: Record<PlanKey, Omit<PlanAccess, 'key' | 'rawHandle'>> = {
  starter: {
    label: 'Starter',
    paid: false,
    maxBundles: 1,
    maxVolumeProducts: 0,
    canUseVolume: false,
    canUseSuggestions: false,
  },
  growth: {
    label: 'Growth',
    paid: true,
    maxBundles: 25,
    maxVolumeProducts: 25,
    canUseVolume: true,
    canUseSuggestions: false,
  },
  pro: {
    label: 'Pro',
    paid: true,
    maxBundles: 250,
    maxVolumeProducts: 250,
    canUseVolume: true,
    canUseSuggestions: true,
  },
};

export function normalizePlanHandle(raw: string | null | undefined): PlanKey | null {
  if (!raw) return null;
  const handle = raw.trim().toLowerCase().replace(/_/g, '-');
  if (handle === 'pro') return 'pro';
  if (handle === 'growth') return 'growth';
  if (['starter', 'free-launch', 'free', 'launch'].includes(handle)) return 'starter';
  return null;
}

export function planDefinition(key: PlanKey, rawHandle: string | null = null): PlanAccess {
  return { key, rawHandle, ...PLAN_LIMITS[key] };
}

export async function getShopPlan(admin: AdminClient, shop: string): Promise<PlanAccess> {
  const token = process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN;
  const partnerId = process.env.SHOPIFY_PARTNER_ID;
  if (!token || !partnerId || !/^\d+$/.test(partnerId)) {
    throw new Error('Partner API billing verification is not configured');
  }

  const identityResponse = await admin.graphql(`#graphql
    query BillingIdentity {
      shop { id myshopifyDomain }
      app { id }
    }
  `);
  if (!identityResponse.ok) throw new Error('Unable to verify Shopify billing identity');
  const identity = (await identityResponse.json()) as {
    data?: { shop?: { id: string; myshopifyDomain: string }; app?: { id: string } };
    errors?: unknown;
  };
  const shopId = identity.data?.shop?.id;
  const appId = identity.data?.app?.id;
  if (
    identity.errors ||
    identity.data?.shop?.myshopifyDomain !== shop ||
    !shopId?.startsWith('gid://shopify/Shop/') ||
    !appId?.startsWith('gid://shopify/App/')
  ) {
    throw new Error('Unable to verify Shopify billing identity');
  }

  const response = await fetch(`https://partners.shopify.com/${partnerId}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': token,
    },
    body: JSON.stringify({
      query: `query ActiveSubscription($appId: ID!, $shopId: ID!) {
        activeSubscription(appId: $appId, shopId: $shopId) {
          items { handle }
        }
      }`,
      variables: { appId, shopId },
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Partner API billing verification failed (${response.status})`);
  const result = (await response.json()) as {
    data?: { activeSubscription?: { items: { handle: string | null }[] } | null };
    errors?: unknown;
  };
  if (result.errors || !result.data || result.data.activeSubscription === undefined) {
    throw new Error('Partner API billing verification returned an invalid response');
  }
  const subscription = result.data.activeSubscription;
  if (!subscription) return planDefinition('starter');

  const rawHandle = subscription.items.map((item) => item.handle).find((handle) =>
    normalizePlanHandle(handle),
  );
  const key = normalizePlanHandle(rawHandle);
  if (!key) throw new Error('Partner API returned an unrecognized subscription plan');
  return planDefinition(key, rawHandle);
}

export function getPlanSelectionUrl(shop: string): string {
  const storeHandle = shop.replace(/\.myshopify\.com$/i, '').split('.')[0];
  const appHandle = process.env.SHOPIFY_APP_HANDLE ?? 'klyna-bundles';
  return `https://admin.shopify.com/store/${storeHandle}/charges/${appHandle}/pricing_plans`;
}

export function planLimitMessage(plan: PlanAccess, feature: 'bundles' | 'volume'): string {
  if (feature === 'bundles') {
    return `${plan.label} includes ${plan.maxBundles} bundle. Upgrade to Growth or Pro for more bundles.`;
  }
  return `${plan.label} includes bundle drafts only. Upgrade to Growth or Pro to create quantity-break tiers.`;
}
