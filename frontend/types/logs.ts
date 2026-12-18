export interface MonitorLog {
  _id: string;
  apiConfigId: string;
  isUp: boolean;
  statusCode?: number | null;
  responseTime: number;
  error?: string | null;
  checkedAt: string;
}
