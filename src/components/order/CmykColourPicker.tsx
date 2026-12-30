import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { clampInk, cmykToHex, hexToCmyk, type CmykColour } from '@/lib/cmykColour';

const channels = [['c', 'Cyan'], ['m', 'Magenta'], ['y', 'Yellow'], ['k', 'Black']] as const;

export default function CmykColourPicker({ id, label, value, onChange }: {
  id: string; label: string; value: string; onChange: (hex: string) => void;
}) {
  const uid = useId();
  const [ink, setInk] = useState(() => hexToCmyk(value));
  const lastHex = useRef(value);
  useEffect(() => {
    if (value.toUpperCase() !== lastHex.current.toUpperCase()) setInk(hexToCmyk(value));
    lastHex.current = value;
  }, [value]);
  const update = (channel: keyof CmykColour, amount: number) => {
    const next = { ...ink, [channel]: clampInk(amount) };
    const hex = cmykToHex(next);
    setInk(next);
    lastHex.current = hex;
    onChange(hex);
  };
  return <div className="flex items-center gap-2">
    <Label htmlFor={id}>{label}</Label>
    <Popover>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" className="h-8 gap-1.5 px-2" aria-label={`${label} CMYK picker`}>
          <span aria-hidden="true" className="h-5 w-5 border border-border" style={{ backgroundColor: value }} />
          <span className="text-xs">CMYK</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-1rem)] space-y-3" aria-label={`${label} CMYK controls`}>
        <p className="text-sm font-medium">{label} · CMYK</p>
        {channels.map(([key, name]) => <div key={key} className="grid grid-cols-[1rem_1fr_4.5rem] items-center gap-3">
          <Label htmlFor={`${uid}-${key}`} title={name}>{key.toUpperCase()}</Label>
          <Slider min={0} max={100} step={0.1} value={[ink[key]]} onValueChange={([amount]) => update(key, amount)} aria-label={`${label} ${name} percentage slider`} />
          <div className="flex items-center gap-1">
            <Input id={`${uid}-${key}`} type="number" min={0} max={100} step={0.1} value={ink[key]} onChange={e => update(key, Number(e.target.value))} className="h-8 px-1.5 text-xs" aria-label={`${label} ${name} percentage`} />
            <span className="text-xs text-muted-foreground">%</span>
          </div>
        </div>)}
        <div className="flex items-center gap-2 border-t pt-3">
          <span aria-hidden="true" className="h-8 w-8 shrink-0 border border-border" style={{ backgroundColor: value }} />
          <span className="text-xs text-muted-foreground">Screen hex</span><output className="ml-auto font-mono text-xs" aria-label={`${label} screen hex`}>{value.toUpperCase()}</output>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">Screen preview is approximate. CMYK values are converted to a screen colour; final print conversion depends on the print profile and paper.</p>
      </PopoverContent>
    </Popover>
  </div>;
}