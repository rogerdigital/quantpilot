import { Button } from '@quantpilot/ui';
import { type ReactNode, useCallback, useState } from 'react';
import { CheckIcon, CircleIcon, InfoIcon, SearchIcon, WarningIcon } from '../common/AppIcons.tsx';
import {
  body,
  btnSkip,
  featureDesc,
  featureIcon,
  featureItem,
  featureList,
  featureText,
  featureTitle,
  footer,
  header,
  overlay,
  progress,
  progressBar,
  progressBarActive,
  stepContent,
  subtitle,
  title,
  wizard,
} from './Onboarding.css.js';

const STORAGE_KEY = 'qp-onboarding-complete';

interface Step {
  id: string;
  title: string;
  subtitle: string;
  content: ReactNode;
}

interface OnboardingWizardProps {
  locale?: 'zh' | 'en';
  onComplete: () => void;
}

function isOnboardingComplete(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function markComplete() {
  try {
    localStorage.setItem(STORAGE_KEY, 'true');
  } catch {
    // ignore
  }
}

const FEATURES_ZH = [
  { icon: <SearchIcon />, title: '策略研究', desc: '查看策略目录、指标和当前研究上下文' },
  { icon: <CircleIcon />, title: '历史回测', desc: '用核心引擎验证策略的历史表现' },
  { icon: <CheckIcon />, title: '执行复核', desc: '在执行台审批计划并查看订单与持仓' },
];

const FEATURES_EN = [
  {
    icon: <SearchIcon />,
    title: 'Strategy Research',
    desc: 'Review the strategy catalog, metrics, and current research context',
  },
  {
    icon: <CircleIcon />,
    title: 'Historical Backtests',
    desc: 'Validate strategy performance with the core engine',
  },
  {
    icon: <CheckIcon />,
    title: 'Execution Review',
    desc: 'Approve plans and inspect orders and positions in the execution console',
  },
];

export function OnboardingWizard({ locale = 'en', onComplete }: OnboardingWizardProps) {
  const [currentStep, setCurrentStep] = useState(0);

  const steps: Step[] = [
    {
      id: 'welcome',
      title: locale === 'zh' ? '欢迎使用 QuantPilot' : 'Welcome to QuantPilot',
      subtitle:
        locale === 'zh'
          ? '本地优先的量化研究与执行控制台。'
          : 'A local-first quantitative research and execution console.',
      content: (
        <div className={featureList}>
          {(locale === 'zh' ? FEATURES_ZH : FEATURES_EN).map((f) => (
            <div key={f.title} className={featureItem}>
              <div className={featureIcon}>{f.icon}</div>
              <div className={featureText}>
                <div className={featureTitle}>{f.title}</div>
                <div className={featureDesc}>{f.desc}</div>
              </div>
            </div>
          ))}
        </div>
      ),
    },
    {
      id: 'integrations',
      title: locale === 'zh' ? '检查接入状态' : 'Review Integrations',
      subtitle:
        locale === 'zh'
          ? '设置页显示本地运行时报告的行情与 Broker 状态。'
          : 'Settings shows market-data and broker state reported by the local runtime.',
      content: (
        <div className={featureList}>
          <div className={featureItem}>
            <div className={featureIcon}>
              <InfoIcon />
            </div>
            <div className={featureText}>
              <div className={featureTitle}>{locale === 'zh' ? '行情状态' : 'Market Data'}</div>
              <div className={featureDesc}>
                {locale === 'zh'
                  ? '确认最近成功周期中的行情提供方和同步时间'
                  : 'Confirm the provider and sync time from the latest successful cycle'}
              </div>
            </div>
          </div>
          <div className={featureItem}>
            <div className={featureIcon}>
              <CircleIcon />
            </div>
            <div className={featureText}>
              <div className={featureTitle}>{locale === 'zh' ? 'Broker 状态' : 'Broker State'}</div>
              <div className={featureDesc}>
                {locale === 'zh'
                  ? '只有完整周期成功后才将连接状态视为可信'
                  : 'Connectivity is trusted only after a complete successful cycle'}
              </div>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'risk',
      title: locale === 'zh' ? '设置风控参数' : 'Set Risk Parameters',
      subtitle:
        locale === 'zh'
          ? '配置止损、仓位限制等风控参数，保护你的资金安全。'
          : 'Configure stop-loss, position limits, and other risk parameters to protect your capital.',
      content: (
        <div className={featureList}>
          <div className={featureItem}>
            <div className={featureIcon}>
              <WarningIcon />
            </div>
            <div className={featureText}>
              <div className={featureTitle}>{locale === 'zh' ? '风险限制' : 'Risk Limits'}</div>
              <div className={featureDesc}>
                {locale === 'zh'
                  ? '设置最大持仓、单日亏损和组合回撤限制'
                  : 'Set position, daily-loss, and portfolio-drawdown limits'}
              </div>
            </div>
          </div>
          <div className={featureItem}>
            <div className={featureIcon}>
              <CheckIcon />
            </div>
            <div className={featureText}>
              <div className={featureTitle}>
                {locale === 'zh' ? '审批阈值' : 'Approval Threshold'}
              </div>
              <div className={featureDesc}>
                {locale === 'zh'
                  ? '配置需要人工审批的执行名义金额阈值'
                  : 'Configure the execution notional that requires operator approval'}
              </div>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'backtest',
      title: locale === 'zh' ? '运行第一次回测' : 'Run Your First Backtest',
      subtitle:
        locale === 'zh'
          ? '选择策略和历史数据区间，评估策略表现。'
          : 'Select a strategy and historical date range to evaluate performance.',
      content: (
        <div className={featureList}>
          <div className={featureItem}>
            <div className={featureIcon}>
              <SearchIcon />
            </div>
            <div className={featureText}>
              <div className={featureTitle}>{locale === 'zh' ? '选择策略' : 'Select Strategy'}</div>
              <div className={featureDesc}>
                {locale === 'zh'
                  ? '从策略库中选择一个评分较高的策略'
                  : 'Choose a high-scoring strategy from your strategy library'}
              </div>
            </div>
          </div>
          <div className={featureItem}>
            <div className={featureIcon}>
              <CircleIcon />
            </div>
            <div className={featureText}>
              <div className={featureTitle}>
                {locale === 'zh' ? '设置时间区间' : 'Set Date Range'}
              </div>
              <div className={featureDesc}>
                {locale === 'zh'
                  ? '从 30 天、90 天或 1 年预设窗口开始回测'
                  : 'Start with a 30-day, 90-day, or 1-year backtest window'}
              </div>
            </div>
          </div>
        </div>
      ),
    },
  ];

  const handleNext = useCallback(() => {
    if (currentStep < steps.length - 1) {
      setCurrentStep((prev) => prev + 1);
    } else {
      markComplete();
      onComplete();
    }
  }, [currentStep, steps.length, onComplete]);

  const handleBack = useCallback(() => {
    setCurrentStep((prev) => Math.max(0, prev - 1));
  }, []);

  const handleSkip = useCallback(() => {
    markComplete();
    onComplete();
  }, [onComplete]);

  const step = steps[currentStep];
  const isLast = currentStep === steps.length - 1;

  return (
    <div className={overlay}>
      <div className={wizard}>
        <div className={header}>
          <div className={progress}>
            {steps.map((s, i) => (
              <div
                key={s.id}
                className={`${progressBar}${i <= currentStep ? ` ${progressBarActive}` : ''}`}
              />
            ))}
          </div>
          <h2 className={title}>{step.title}</h2>
          <p className={subtitle}>{step.subtitle}</p>
        </div>

        <div className={body}>
          <div className={stepContent} key={step.id}>
            {step.content}
          </div>
        </div>

        <div className={footer}>
          <div>
            {currentStep > 0 && (
              <Button variant="secondary" size="md" onClick={handleBack}>
                {locale === 'zh' ? '上一步' : 'Back'}
              </Button>
            )}
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button type="button" className={btnSkip} onClick={handleSkip}>
              {locale === 'zh' ? '跳过引导' : 'Skip tour'}
            </button>
            <Button variant="primary" size="md" onClick={handleNext}>
              {isLast
                ? locale === 'zh'
                  ? '开始使用'
                  : 'Get Started'
                : locale === 'zh'
                  ? '下一步'
                  : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export { isOnboardingComplete };
