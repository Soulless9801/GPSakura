import { useEffect, useState, type CSSProperties, type PointerEvent } from "react";
import { hexToRGB, rgbToHex, normalizeHex, hsvToRGB, hexToHsv, type HSV, type RGB } from "/src/utils/colors";

import "./ColorSelector.css";

import Modal from "/src/components/tools/Modal/Modal";
import Form from "/src/components/tools/Form/Form";

const DEFAULT_COLOR = "#3b82f6";

interface ColorInputProps {
	value: string;
	onChange: (value: string) => void;
}

/** Calls `onDrag` with the pointer's place in the element, from 0 to 1, while it is pressed. */
function dragHandlers(onDrag: (x: number, y: number) => void) {
	const report = (event: PointerEvent<HTMLDivElement>): void => {
		const element = event.currentTarget;
		if (!element.hasPointerCapture(event.pointerId)) {return;}
		const box = element.getBoundingClientRect();
		const clamp = (value: number) => Math.min(1, Math.max(0, value));
		onDrag(clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height));
	};
	return {
		onPointerDown: (event: PointerEvent<HTMLDivElement>): void => {
			event.currentTarget.setPointerCapture(event.pointerId);
			report(event);
		},
		onPointerMove: report,
		onPointerUp: report,
	};
}

function HSVInput({ value, onChange }: ColorInputProps) {

	// Kept apart from `value`, because a hex color forgets the hue of black, white and gray.
	const [hsv, setHSV] = useState(() => hexToHsv(value));
	const [hue, saturation, brightness] = hsv;
	const toHex = (color: HSV): string => rgbToHex(hsvToRGB(...color));

	useEffect(() => {
		setHSV(current => toHex(current) === value ? current : hexToHsv(value));
	}, [value]);

	const change = (next: HSV): void => {
		setHSV(next);
		onChange(toHex(next));
	};

	return (
		<div className="colorSelectorMenuControls">
			<div
				className="colorSelectorPickerSurface"
				style={{ backgroundColor: toHex([hue, 1, 1]) }}
				{...dragHandlers((x, y) => { change([hue, x, 1 - y]); })}
			>
				<div className="colorSelectorPickerWhite" />
				<div className="colorSelectorPickerBlack" />
				<div
					className="colorSelectorPickerHandle"
					style={{ left: `${String(saturation * 100)}%`, top: `${String((1 - brightness) * 100)}%` }}
				/>
			</div>
			<div
				className="colorSelectorHueSlider"
				{...dragHandlers(x => { change([x * 359.999, saturation, brightness]); })}
			>
				<div className="colorSelectorHueHandle" style={{ left: `${String(hue / 360 * 100)}%` }} />
			</div>
		</div>
	);
}

function HexInput({ value, onChange }: ColorInputProps) {

	const [draft, setDraft] = useState(value);

	useEffect(() => {
		setDraft(value);
	}, [value]);

	const submit = () => {
		const hex = normalizeHex(draft);
		if (hex) {onChange(hex);}
	};

	return (
		<div className="colorSelectorMenuSection colorSelectorMenuSectionCompact">
			<label className="colorSelectorHexField">
				<div className="colorSelectorHexFieldRow">
					<input
						type="text"
						value={draft}
						onChange={event => { setDraft(event.target.value); }}
						onKeyDown={event => {
							if (event.key === "Enter") {submit();}
						}}
						onBlur={submit}
						placeholder={DEFAULT_COLOR}
					/>
				</div>
			</label>
		</div>
	);
}

interface RGBInputProps {
	value: RGB;
	onChange: (value: RGB) => void;
	getFieldStyle?: (channel: number) => CSSProperties;
}

export function RGBInput({ value, onChange, getFieldStyle }: RGBInputProps) {
	return (
		<div className="colorSelectorMenuSection colorSelectorMenuSectionCompact">
			<div className="colorSelectorRGBField">
				<div className="colorSelectorRGBFieldRow">
					{["R", "G", "B"].map((label, channel) => (
						<label className="colorSelectorRGBChannel" key={label}>
							<span>{label}</span>
							<Form
								init={value[channel]}
								min={0}
								max={255}
								onChange={next => {
									const color: RGB = [...value];
									color[channel] = next;
									onChange(color);
								}}
								style={getFieldStyle?.(channel)}
								notifyOnInitChange={false}
							/>
						</label>
					))}
				</div>
			</div>
		</div>
	);
}

function ColorMenu({ value, onChange }: ColorInputProps) {
	return (
		<div className="colorSelectorMenu">
			<div className="colorSelectorMenuSection">
				<div className="colorSelectorMenuHero">
					<div className="colorSelectorMenuHeroCopy">
						<span className="colorSelectorMenuEyebrow">current color</span>
						<strong>{value.toUpperCase()}</strong>
					</div>
					<div className="colorSelectorMenuHeroSwatch" style={{ backgroundColor: value }} />
				</div>

				<HSVInput value={value} onChange={onChange} />

				<HexInput value={value} onChange={onChange} />

				<RGBInput value={hexToRGB(value) ?? [0, 0, 0]} onChange={rgb => { onChange(rgbToHex(rgb)); }} />
			</div>
		</div>
	);
}

interface ColorSelectorProps extends ColorInputProps {
	label: string;
}

export default function ColorSelector({ value, onChange, label }: ColorSelectorProps) {
	const hex = normalizeHex(value) ?? DEFAULT_COLOR;

	return (
		<div className="ui-panel ui-stack colorSelector">
			<div className="colorSelectorHeader">
				<span className="colorSelectorLabel">{label}</span>
				<span className="colorSelectorHex">{hex.toUpperCase()}</span>
			</div>

			<div className="colorSelectorPickerRow">
				<Modal
					title="Color Menu"
					description={<ColorMenu value={hex} onChange={onChange} />}
					buttonText="Menu"
					buttonClassName="colorSelectorPaletteButton"
				/>
				<div className="colorSelectorPreview" style={{ backgroundColor: hex }} />
			</div>
		</div>
	);
}
