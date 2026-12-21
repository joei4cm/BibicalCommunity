import { messageClient } from "@logoshome/shared";
import { api, apiUrl, getToken } from "./api";
import { encryptGroupFanout } from "./group-fanout";
import { encryptChatMessage } from "./secure-chat";
import { plainKey, writeChatPreview, writePlainSync } from "./chat-local";
import { chatPreview } from "./chat-display";

export const { changeMessage, editText, prepareForward } = messageClient({
  api,
  apiUrl,
  getToken,
  encryptChatMessage,
  encryptGroupFanout,
  uuid: () => crypto.randomUUID(),
  media: () => import("./media-crypto"),
  remember(message, plaintext, target) {
    writePlainSync(plainKey(message), plaintext, message.expiresAt);
    if (!message.expiresAt && message.createdAt)
      writeChatPreview(target, chatPreview(plaintext), message.createdAt);
  },
});
