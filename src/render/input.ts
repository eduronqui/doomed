import type { TouchState } from '../ui/touch';

export interface RawControls {
  keyX: number;
  keyY: number;
  sticks: TouchState;
  pointer: { x: number; y: number };
  mouseFire: boolean;
  fireKey: boolean;
}

/** `aimAngle` is null when the aim follows the mouse pointer; the scene turns the pointer into a world point. */
export interface MixedControls {
  moveX: number;
  moveY: number;
  fire: boolean;
  aimAngle: number | null;
}

/**
 * Mixes the keyboard, the mouse and the touch sticks into one move, aim and fire.
 * Keys win over the move stick. The aim follows the mouse until the player moves by keys;
 * then it follows the walking direction, and the aim stick always wins while it is held.
 * Moving or clicking the mouse gives the aim back to the pointer.
 */
export class ControlMixer {
  private byKeys = false;
  private angle = 0;
  private lastPointer = { x: -1, y: -1 };
  private lastMove = { x: 0, y: 0 };

  reset(): void {
    this.byKeys = false;
  }

  mix(c: RawControls): MixedControls {
    const moveX = c.keyX || c.sticks.moveX;
    const moveY = c.keyY || c.sticks.moveY;
    const pointerMoved = c.pointer.x !== this.lastPointer.x || c.pointer.y !== this.lastPointer.y;
    this.lastPointer = { ...c.pointer };
    const moving = moveX !== 0 || moveY !== 0;
    const moveChanged = moving && (moveX !== this.lastMove.x || moveY !== this.lastMove.y);
    this.lastMove = { x: moveX, y: moveY };
    if (c.mouseFire || pointerMoved) this.byKeys = false;
    else if (moveChanged) this.byKeys = true;
    if (c.sticks.isAiming) {
      this.byKeys = true;
      this.angle = c.sticks.aimAngle;
    } else if (this.byKeys && moving) this.angle = Math.atan2(moveY, moveX);
    return { moveX, moveY, fire: c.mouseFire || c.fireKey || c.sticks.isFiring, aimAngle: this.byKeys ? this.angle : null };
  }
}
