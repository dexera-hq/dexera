import { MotionConfig, type ReducedMotionConfig, useReducedMotion } from "motion/react";
import { createContext, type ReactNode, useContext } from "react";

const MotionPreferenceContext = createContext<boolean | undefined>(undefined);

export function MotionProvider({
  children,
  reducedMotion = "user",
}: {
  children: ReactNode;
  reducedMotion?: ReducedMotionConfig;
}) {
  const userPrefersReducedMotion = Boolean(useReducedMotion());
  const shouldReduceMotion =
    reducedMotion === "always" || (reducedMotion === "user" && userPrefersReducedMotion);

  return (
    <MotionPreferenceContext.Provider value={shouldReduceMotion}>
      <MotionConfig reducedMotion={reducedMotion}>{children}</MotionConfig>
    </MotionPreferenceContext.Provider>
  );
}

export function useMotionPreference() {
  const configuredPreference = useContext(MotionPreferenceContext);
  const userPrefersReducedMotion = Boolean(useReducedMotion());
  return configuredPreference ?? userPrefersReducedMotion;
}
