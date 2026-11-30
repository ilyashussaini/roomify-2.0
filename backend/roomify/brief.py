"""Build the live image-edit instructions from the submitted plan revision."""
import re

DEFAULT_IMAGE_MODEL = "gpt-image-2.6-sunburst"
STYLE_BRIEFS = {
    "Modern": "Tailored low seating, slim walnut casework, brushed steel and honed stone. "
              "Balance crisp horizontal lines with soft upholstery and carefully placed sculptural lamps.",
    "Scandinavian": "Use light birch cabinetry, spindle-back chairs, wool and linen in quiet ivory "
                    "and muted greens. Give each functional piece the warmth of a lived-in Nordic home.",
    "Minimalist": "Use flush storage, pale mineral plaster, a low platform bed or sofa and a few "
                  "deliberate matte objects. Keep the rooms fully functional with generous negative space.",
    "Industrial": "Pair blackened steel frames and worn leather with warm timber, restrained exposed "
                  "brick and task pendants. Apply loft materials within the existing partitions.",
}
LIGHT_BRIEFS = {
    "Daylight": "Let soft directional daylight enter through the drawn windows, with subtle bounce light.",
    "Warm evening": "Layer warm pools of lamplight with cooler exterior light at the windows.",
    "Overcast": "Use broad diffuse window light, restrained highlights and soft contact shadows.",
}
# Translate familiar labels into functions. Arbitrary room names need not leave the server.
ROOM_USES = {
    "bedroom": {"bed", "bedroom", "boudoir"}, "living": {"living", "lounge", "sitting"},
    "dining": {"dining"}, "kitchen": {"kitchen", "scullery"}, "bathroom": {"bath", "bathroom", "wc", "lavatory"},
    "circulation": {"hallway", "corridor", "landing", "vestibule", "stair", "stairs"},
    "office": {"office", "study"}, "storage": {"closet", "cupboard", "pantry", "storage"},
    "workshop": {"workshop"}, "studio": {"studio"}, "café": {"cafe", "café"},
}


def design_prompt(style, lighting, floor_finish, rooms=()):
    floor = ("Choose floors consistent with the style." if floor_finish == "Style palette"
             else f"Use {floor_finish.lower()} floors in the main occupied spaces.")
    brief = (
        "Create one photorealistic architectural portfolio image from the supplied floor plan. "
        "Frame the entire roofless building as a three-quarter elevated isometric cutaway, with parallel "
        "verticals, visible floor thickness, low cut walls, a neutral studio ground and space around all edges. "
        "Keep the front/back and left/right relationships, exterior footprint, relative room sizes, internal "
        "partitions, windows, door openings and stairs from the drawing. Preserve L-shaped and open-plan spaces. "
        "Keep routes between openings traversable and door swings free of furniture. "
        "Use the drawing's labels and fixtures to infer function. Furnish each identifiable occupied room: "
        "sofas, rugs and tables in living areas; beds and bedside lights in bedrooms; cabinetry, appliances "
        "and worktops in kitchens; plausible sanitary fixtures in bathrooms. Keep storage and circulation "
        "spaces appropriately sparse. Scale furniture to doors and fit it within walls. "
        "Render tangible grain, fabric weave, realistic roughness, thickness, reflected light and grounded "
        "shadows. Omit plan lettering, dimensions, legends and captions from the finished image. "
        f"Style: {style}. {STYLE_BRIEFS[style]} Lighting: {lighting}. {LIGHT_BRIEFS[lighting]} {floor}"
    )
    if not rooms:
        return brief
    hints = []
    for room in rooms:
        words = set(re.findall(r"\w+", room["name"].casefold()))
        uses = "/".join(label for label, aliases in ROOM_USES.items() if words & aliases)
        x, y, w, h = (room[k] for k in ("x", "y", "width", "height"))
        bounds = ", ".join(f"{100 * v:.1f}" for v in (x, y, x + w, y + h))
        hints.append(f"{uses or 'space'} [{bounds}]")
    return (brief + "\nApproximate saved room extents in source-image percent [left, top, right, bottom], "
            "origin at upper left. Use these for relative placement and inferred use. Bounding boxes can "
            "overlap, omit rooms or include empty space. Trace walls and openings from the image itself.\n"
            + "\n".join(hints))
