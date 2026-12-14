// 十三支觀戰：被觀戰者的管理清單（還沒回應的申請、已同意的人）。GET ?roomId=…&playerId=…（要是那個座位本人）
import { thirteenSpectate } from "@/lib/spectate/thirteen";

export const GET = thirteenSpectate.manage;
