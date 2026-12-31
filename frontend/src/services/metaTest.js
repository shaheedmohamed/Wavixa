import api from './api';

const BASE = '/meta-test';

class MetaTestService {
  dashboard() {
    return api.get(`${BASE}/dashboard`);
  }

  setup() {
    return api.get(`${BASE}/setup`);
  }

  status() {
    return api.get(`${BASE}/status`);
  }

  report() {
    return api.get(`${BASE}/report`);
  }

  connectUrl() {
    return api.get(`${BASE}/connect`);
  }

  startConnect() {
    return api.post(`${BASE}/connect/start`, {});
  }

  startSignupAttempt(payload = {}) {
    return api.post(`${BASE}/signup-attempts/start`, payload);
  }

  recordSignupAttemptEvent(payload) {
    return api.post(`${BASE}/signup-attempts/event`, payload);
  }

  embeddedSignupConfig() {
    return api.get(`${BASE}/embedded-signup/config`);
  }

  embeddedSignupCallback(payload) {
    return api.post(`${BASE}/embedded-signup/callback`, payload);
  }

  disconnect() {
    return api.post(`${BASE}/disconnect`);
  }

  accounts() {
    return api.get(`${BASE}/accounts`);
  }

  syncAccounts() {
    return api.post(`${BASE}/accounts/sync`);
  }

  phoneNumbers() {
    return api.get(`${BASE}/phone-numbers`);
  }

  syncPhoneNumbers() {
    return api.post(`${BASE}/phone-numbers/sync`);
  }

  registerPhone(id) {
    return api.post(`${BASE}/phone-numbers/${id}/register`);
  }

  addPhoneNumber(payload) {
    return api.post(`${BASE}/phone-numbers`, payload);
  }

  sendPhoneCode(id, method = 'SMS') {
    return api.post(`${BASE}/phone-numbers/${id}/send-code`, { method });
  }

  verifyPhone(id, code) {
    return api.post(`${BASE}/phone-numbers/${id}/verify`, { code });
  }

  deletePhoneNumber(id) {
    return api.delete(`${BASE}/phone-numbers/${id}`);
  }

  chats(params = {}) {
    return api.get(`${BASE}/chats`, { params });
  }

  chatMessages(peer, since = 0) {
    return api.get(`${BASE}/chats/messages`, { params: { peer, since } });
  }

  chatSend(peer, message, phoneNumberId = null, replyTo = null) {
    return api.post(`${BASE}/chats/send`, { peer, message, phone_number_id: phoneNumberId, reply_to: replyTo });
  }

  chatSendMedia(peer, formData) {
    formData.append('peer', peer);
    return api.post(`${BASE}/chats/send-media`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  }

  chatReact(messageId, emoji) {
    return api.post(`${BASE}/chats/react`, { message_id: messageId, emoji });
  }

  chatForward(peer, messageIds, phoneNumberId = null) {
    return api.post(`${BASE}/chats/forward`, { peer, message_ids: messageIds, phone_number_id: phoneNumberId });
  }

  chatHide(messageIds) {
    return api.post(`${BASE}/chats/hide`, { message_ids: messageIds });
  }

  chatTyping(peer, phoneNumberId = null) {
    return api.post(`${BASE}/chats/typing`, { peer, phone_number_id: phoneNumberId });
  }

  chatSetName(peer, name) {
    return api.post(`${BASE}/chats/name`, { peer, name });
  }

  chatMediaUrl(id) {
    return `/api${BASE}/chats/media/${id}`;
  }

  templates() {
    return api.get(`${BASE}/templates`);
  }

  syncTemplates() {
    return api.post(`${BASE}/templates/sync`);
  }

  createTemplate(data) {
    return api.post(`${BASE}/templates`, data);
  }

  deleteTemplate(id) {
    return api.delete(`${BASE}/templates/${id}`);
  }

  campaigns(params = {}) {
    return api.get(`${BASE}/campaigns`, { params });
  }

  campaignStats() {
    return api.get(`${BASE}/campaigns/stats`);
  }

  campaign(id) {
    return api.get(`${BASE}/campaigns/${id}`);
  }

  createCampaign(data) {
    return api.post(`${BASE}/campaigns`, data);
  }

  updateCampaign(id, data) {
    return api.put(`${BASE}/campaigns/${id}`, data);
  }

  deleteCampaign(id) {
    return api.delete(`${BASE}/campaigns/${id}`);
  }

  validateCampaignRecipients(data) {
    // Accepts either {recipients: [...]} or a FormData with a `file` field.
    return api.post(`${BASE}/campaigns/validate-recipients`, data);
  }

  saveCampaignRecipients(id, recipients) {
    return api.post(`${BASE}/campaigns/${id}/recipients`, { recipients });
  }

  campaignRecipients(id, params = {}) {
    return api.get(`${BASE}/campaigns/${id}/recipients`, { params });
  }

  launchCampaign(id) {
    return api.post(`${BASE}/campaigns/${id}/launch`);
  }

  pauseCampaign(id) {
    return api.post(`${BASE}/campaigns/${id}/pause`);
  }

  messages(params = {}) {
    return api.get(`${BASE}/messages`, { params });
  }

  conversation(phone, params = {}) {
    return api.get(`${BASE}/messages/conversation/${encodeURIComponent(phone)}`, { params });
  }

  sendMessage(data) {
    return api.post(`${BASE}/messages/send`, data);
  }

  reply(id, message) {
    return api.post(`${BASE}/messages/${id}/reply`, { message });
  }

  logs() {
    return api.get(`${BASE}/logs`);
  }

  // «البياع» seller bot
  sellerBotOverview() {
    return api.get(`${BASE}/seller-bot/overview`);
  }

  sellerBotUpdateSettings(data) {
    return api.put(`${BASE}/seller-bot/settings`, data);
  }

  sellerBotConversations(params = {}) {
    return api.get(`${BASE}/seller-bot/conversations`, { params });
  }

  sellerBotConversationMessages(id) {
    return api.get(`${BASE}/seller-bot/conversations/${id}/messages`);
  }

  sellerBotPauseConversation(id) {
    return api.post(`${BASE}/seller-bot/conversations/${id}/pause`);
  }

  sellerBotResumeConversation(id) {
    return api.post(`${BASE}/seller-bot/conversations/${id}/resume`);
  }

  sellerBotOrders(params = {}) {
    return api.get(`${BASE}/seller-bot/orders`, { params });
  }

  sellerBotProducts(params = {}) {
    return api.get(`${BASE}/seller-bot/products`, { params });
  }

  sellerBotSyncProducts() {
    return api.post(`${BASE}/seller-bot/products/sync`);
  }

  sellerBotKnowledge(params = {}) {
    return api.get(`${BASE}/seller-bot/knowledge`, { params });
  }

  sellerBotStoreKnowledge(data) {
    return api.post(`${BASE}/seller-bot/knowledge`, data);
  }

  sellerBotUpdateKnowledge(id, data) {
    return api.put(`${BASE}/seller-bot/knowledge/${id}`, data);
  }

  sellerBotDeleteKnowledge(id) {
    return api.delete(`${BASE}/seller-bot/knowledge/${id}`);
  }

  sellerBotCoach(params = {}) {
    return api.get(`${BASE}/seller-bot/coach`, { params });
  }

  sellerBotLogs(params = {}) {
    return api.get(`${BASE}/seller-bot/logs`, { params });
  }

  sellerBotOrderConfirmations(params = {}) {
    return api.get(`${BASE}/seller-bot/order-confirmations`, { params });
  }
}

export default new MetaTestService();
