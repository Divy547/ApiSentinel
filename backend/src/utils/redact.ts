// Error text can quote addresses people saved, connection strings or emails. None of that belongs in a log
// or at an error tracking service.
export const redact = (text: string): string =>
  text
    .replace(/\b(mongodb(?:\+srv)?|rediss?):\/\/[^\s"']+/gi, '$1://[hidden]')
    .replace(/(https?:\/\/[^\s"'?#/]+)[^\s"']*/gi, (_m, origin: string) => origin.replace(/\/\/[^@/]*@/, '//'))
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');
