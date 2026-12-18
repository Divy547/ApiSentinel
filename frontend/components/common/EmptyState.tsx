import type { ElementType, ReactNode } from "react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

interface Props {
  title: string;
  description: string;
  icon?: ElementType;
  children?: ReactNode;
}

/** What to show instead of nothing: why it is empty and what to do next. */
export function EmptyState({ title, description, icon: Icon, children }: Props) {
  return (
    <Empty>
      <EmptyHeader>
        {Icon && (
          <EmptyMedia variant="icon">
            <Icon aria-hidden />
          </EmptyMedia>
        )}
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent className="max-w-none flex-row flex-wrap justify-center gap-2">{children}</EmptyContent>}
    </Empty>
  );
}
