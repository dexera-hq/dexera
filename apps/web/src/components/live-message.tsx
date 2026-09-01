import { TextReveal } from "@/components/beui/text-reveal";
import { cn } from "@/lib/utils";

export function LiveMessage({
  children,
  id,
  role,
  className,
}: {
  children?: string | undefined;
  id?: string | undefined;
  role: "alert" | "status";
  className?: string | undefined;
}) {
  const message = children ?? "";

  return (
    <p
      id={id}
      {...(message
        ? { role, "aria-live": role === "alert" ? ("assertive" as const) : ("polite" as const) }
        : {})}
      className={cn("min-h-4 text-sm text-muted-foreground", className)}
    >
      {message ? (
        <>
          <span className="sr-only">{message}</span>
          <span aria-hidden="true">
            <TextReveal key={message} text={message} split="word" />
          </span>
        </>
      ) : null}
    </p>
  );
}
