import { Link, type LinkProps } from "@tanstack/react-router";
import { useId } from "react";

import { Button } from "@/components/ui/button";

interface EmptyStateProps {
  /** The translated title, which names the region. */
  title: string;
  /** The translated text that says where the items come from. */
  description: string;
  /** The page where the items come from. */
  linkTo: NonNullable<LinkProps["to"]>;
  /** The translated text of the link to that page. */
  linkLabel: string;
}

/**
 * What a page shows in place of its list while it has nothing to list:
 * where its items come from, with a link to that page.
 */
export function EmptyState({
  title,
  description,
  linkTo,
  linkLabel,
}: EmptyStateProps) {
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-4 rounded-xl border border-dashed p-6"
    >
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className="font-heading text-lg font-medium">
          {title}
        </h2>
        <p className="text-muted-foreground">{description}</p>
      </div>
      <Button asChild variant="outline" size="lg" className="min-h-11">
        <Link to={linkTo}>{linkLabel}</Link>
      </Button>
    </section>
  );
}
