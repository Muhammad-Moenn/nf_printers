export const apiEndpoints = {
  auth: {
    me: "/api/auth/me",
  },
  orders: {
    realtime: "/api/orders/realtime",
  },
  userOrders: {
    list: "/api/user/orders",
  },
  pricing: {
    predict: "/api/pricing/predict",
    estimate: "/api/pricing/estimate",
  },
  ai: {
    analyzePrintingRequirement: "/api/ai/analyze",
    clarifyPrintingRequirement: "/api/ai/clarify",
    marketResearch: "/api/ai/market-research",
    printingRequirementAnalysis: (id: string) => `/api/ai/analysis/${encodeURIComponent(id)}`,
    orderDrafts: "/api/ai/drafts",
    orderDraft: (id: string) => `/api/ai/drafts/${encodeURIComponent(id)}`,
    orderDraftSubmit: (id: string) => `/api/ai/drafts/${encodeURIComponent(id)}/submit`,
  },
  adminMarketRates: {
    list: "/api/admin/market-rates",
    item: (id: string) => `/api/admin/market-rates/${encodeURIComponent(id)}`,
  },
  adminPricingFormulas: {
    list: "/api/admin/pricing-formulas",
    item: (id: string) => `/api/admin/pricing-formulas/${encodeURIComponent(id)}`,
  },
  adminPricingPolicy: "/api/admin/pricing-policy",
  adminServiceKnowledge: {
    list: "/api/admin/service-knowledge",
    item: (id: string) => `/api/admin/service-knowledge/${encodeURIComponent(id)}`,
  },
  uploads: {
    delete: "/api/uploadthing/delete",
  },
  contact: "/api/contact",
  adminMessages: {
    conversations: "/api/admin-message/all-conversations",
    conversation: (conversationId: string) =>
      `/api/admin-message/all-conversations/${conversationId}`,
    sendMessage: (conversationId: string) =>
      `/api/admin-message/all-conversations/${conversationId}/send-message`,
    markSeen: (conversationId: string) =>
      `/api/admin-message/all-conversations/${conversationId}/mark-seen`,
    readStatus: (conversationId: string) =>
      `/api/admin-message/all-conversations/${conversationId}/read-status`,
    latestConversation: "/api/admin-message/latest-converstaion",
    latestMessage: (conversationId: string) =>
      `/api/admin-message/latest-message/${conversationId}`,
    unseenCount: "/api/admin-message/all-unseen-count",
  },
  userMessages: {
    get: "/api/user-message/get-message",
    send: "/api/user-message/send-message",
    unseenCount: "/api/user-message/unseen-count",
  },
} as const;
