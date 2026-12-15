import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Icon } from '../components/icons';

describe('Icon', () => {
  it('keeps outlines hollow under a host rule that fills every svg', () => {
    const { container } = render(
      <>
        <style>{'svg { fill: currentColor }'}</style>
        <Icon name="search" />
      </>,
    );
    expect(container.querySelector('svg')?.style.fill).toBe('none');
  });
});
