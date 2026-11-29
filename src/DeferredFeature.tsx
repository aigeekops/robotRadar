import { Component, Suspense, type ReactNode } from "react";
import type { Lang } from "./types";

type Props = { lang: Lang; children: ReactNode; fallback?: ReactNode };

export default class DeferredFeature extends Component<Props> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { lang, children, fallback } = this.props;
    if (this.state.failed)
      return (
        <div className="empty-state" role="alert">
          <p>{lang === "zh" ? "功能加载失败" : "Feature failed to load"}</p>
          <button onClick={() => location.reload()}>
            {lang === "zh" ? "重新加载" : "Reload"}
          </button>
        </div>
      );
    return (
      <Suspense
        fallback={
          fallback ?? (
            <div className="empty-state" role="status">
              {lang === "zh" ? "正在加载…" : "Loading…"}
            </div>
          )
        }
      >
        {children}
      </Suspense>
    );
  }
}
