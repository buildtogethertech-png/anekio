import { getAisensyConfig } from "./aisensy";
import { schoolWhatsApp } from "./school-whatsapp";
import { getResendConfig } from "./resend";

export type PayShareChannelId = "whatsapp" | "email";

export type PayShareChannels = {
  whatsapp: boolean;
  email: boolean;
};

export async function getPayShareChannels(): Promise<PayShareChannels> {
  const [whatsapp, email, own] = await Promise.all([getAisensyConfig(), getResendConfig(), schoolWhatsApp()]);
  return {
    whatsapp: Boolean(own) || whatsapp.configured,
    email: email.configured,
  };
}
