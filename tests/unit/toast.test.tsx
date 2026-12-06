import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Toast } from '../../src/components/ui';

describe('Toast（v0.4.4 回归：深色模式曾白底白字）', () => {
  it('气泡用固定中性色且带深色模式反转类，不再依赖会翻转的 ink 令牌配白字', () => {
    render(<Toast text="已保存" />);
    const el = screen.getByText('已保存');
    expect(el.className).toContain('bg-neutral-900/90');
    expect(el.className).toContain('dark:bg-neutral-100/95');
    expect(el.className).toContain('dark:text-neutral-900');
    expect(el.className).not.toContain('bg-ink');
  });
  it('无文本时不渲染', () => {
    const { container } = render(<Toast text={null} />);
    expect(container.firstChild).toBeNull();
  });
});
