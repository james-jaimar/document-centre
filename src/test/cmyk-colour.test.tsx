import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cmykToHex, hexToCmyk } from '@/lib/cmykColour';
import CmykColourPicker from '@/components/order/CmykColourPicker';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('approximate CMYK colour conversion', () => {
  it('converts paper white and black-only ink without division by zero', () => {
    expect(hexToCmyk('#FFFFFF')).toEqual({ c: 0, m: 0, y: 0, k: 0 });
    expect(hexToCmyk('#000000')).toEqual({ c: 0, m: 0, y: 0, k: 100 });
    expect(cmykToHex({ c: 0, m: 0, y: 0, k: 100 })).toBe('#000000');
  });
  it('converts cyan, magenta and yellow independently', () => {
    expect(cmykToHex({ c: 100, m: 0, y: 0, k: 0 })).toBe('#00FFFF');
    expect(cmykToHex({ c: 0, m: 100, y: 0, k: 0 })).toBe('#FF00FF');
    expect(cmykToHex({ c: 0, m: 0, y: 100, k: 0 })).toBe('#FFFF00');
  });
  it('bounds ink percentages and preserves existing hex colours within screen rounding', () => {
    expect(cmykToHex({ c: 150, m: -10, y: NaN, k: 0 })).toBe('#00FFFF');
    expect(cmykToHex(hexToCmyk('#185C53'))).toBe('#185C53');
    expect(hexToCmyk('#fff')).toEqual({ c: 0, m: 0, y: 0, k: 0 });
  });
  it('updates the screen colour while retaining entered ink amounts, including black mixtures', () => {
    function Harness() {
      const [value, setValue] = useState('#FFFFFF');
      return <CmykColourPicker id="test-colour" label="Back colour" value={value} onChange={setValue} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Back colour CMYK picker' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Back colour Cyan percentage' }), { target: { value: '50' } });
    expect(screen.getByLabelText('Back colour screen hex').textContent).toBe('#80FFFF');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Back colour Black percentage' }), { target: { value: '100' } });
    expect(screen.getByLabelText('Back colour screen hex').textContent).toBe('#000000');
    expect(screen.getByRole('spinbutton', { name: 'Back colour Cyan percentage' })).toHaveValue(50);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Back colour Black percentage' }), { target: { value: '0' } });
    expect(screen.getByLabelText('Back colour screen hex').textContent).toBe('#80FFFF');
    expect(screen.getByText(/Screen preview is approximate/)).toBeVisible();
  });
});