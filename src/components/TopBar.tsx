import type {ReactNode} from 'react';
import {Icon} from './Icon.tsx';

interface TopBarProps {
  feedName: string;
  live: boolean;
  onHelp: () => void;
  onSource: () => void;
  sourceLabel?: string;
  children: ReactNode;
}

export function TopBar({feedName, live, onHelp, onSource, sourceLabel = '选择数据来源', children}: TopBarProps) {
  return (
    <header>
      <div className="wrap topbar">
        <a className="brand" href="./index.html" aria-label="见微首页">
          <img src="./mark.svg" width="32" height="32" alt=""/>见微
        </a>
        <nav aria-label="视图">{children}
          <a href="./brief.html" className={location.pathname.endsWith('/brief.html') ? 'active' : undefined}
            aria-current={location.pathname.endsWith('/brief.html') ? 'page' : undefined}><Icon name="brief"/>AI 研判</a>
        </nav>
        <div className="tools">
          <button id="help" aria-label="指标说明" onClick={onHelp}><Icon name="help"/><span>指标说明</span></button>
          <span className="divider"></span>
          <button id="source" aria-label={sourceLabel} onClick={onSource}>
            <span className={live ? 'status live' : 'status'}></span>
            <span id="feedName">{feedName}</span><Icon name="down"/>
          </button>
        </div>
      </div>
    </header>
  );
}
