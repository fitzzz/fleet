// What the hero's drawings share.
export const rgba = (color, alpha) => `rgba(${color},${alpha})`;

// A soft ellipse of light.
export function drawHalo(context, x, y, radiusX, radiusY, color, power) {
  context.save();
  context.translate(x, y);
  context.scale(radiusX, radiusY);
  const light = context.createRadialGradient(0, 0, 0, 0, 0, 1);
  light.addColorStop(0, rgba(color, power));
  light.addColorStop(0.37, rgba(color, power * 0.49));
  light.addColorStop(1, rgba(color, 0));
  context.fillStyle = light;
  context.fillRect(-1, -1, 2, 2);
  context.restore();
}
