import { HeroDemo } from "@/components/landing/hero-demo";
import {
  FaqSection,
  FeatureGrid,
  FinalCta,
  HeroCopy,
  PrivacySection,
  WorkflowSection,
} from "@/components/landing/sections";

export default function LandingPage() {
  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <div className="bg-dots pointer-events-none absolute inset-x-0 top-0 h-[520px]" aria-hidden />
        <div className="relative mx-auto max-w-[1240px] px-5 pb-20 pt-14 sm:pt-20 lg:pb-28 lg:pt-24">
          <div className="grid items-center gap-14 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16">
            <HeroCopy />
            <div className="animate-in" style={{ animationDelay: "120ms" }}>
              <HeroDemo />
              <p className="mt-3 px-1 text-center text-[10px] text-subtle lg:text-left">
                This demo runs the real analyzer and redaction engine on sample data.
              </p>
            </div>
          </div>
        </div>
      </section>

      <WorkflowSection />
      <FeatureGrid />
      <PrivacySection />
      <FaqSection />
      <FinalCta />
    </>
  );
}
