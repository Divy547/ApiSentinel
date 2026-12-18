import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/** A list or page that could not be loaded, with a way to try again. */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Alert className="flex flex-wrap items-center gap-x-3 gap-y-2 [&>svg]:translate-y-0 [&>svg]:text-down">
      <CircleAlert />
      <div className="flex-1 basis-64">
        <AlertTitle className="line-clamp-none">Could not load {what}</AlertTitle>
        <AlertDescription>The server did not answer as expected.</AlertDescription>
      </div>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </Alert>
  );
}
