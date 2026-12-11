<?php
/**
 * Plugin Name:       Elmspur Cascade – Dropdown Redirect
 * Plugin URI:        https://elmspur.com/
 * Description:       A cascading dropdown redirect block for the WordPress block editor. Visitors pick from dependent dropdowns and are redirected to the matching URL. No form builder needed.
 * Version:           1.5.1
 * Requires at least: 6.2
 * Requires PHP:      7.4
 * Author:            Elmspur
 * Author URI:        https://elmspur.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       elmspur-cascade
 */

defined( 'ABSPATH' ) || exit;

/**
 * Deepest cascade both blocks support: the front end, the visual builder and
 * the per-level placeholder settings all read this one value (the editor gets
 * it through crd_editor_settings()). To give a new level its own
 * placeholder setting, also add a matching placeholderN attribute to
 * block.json and nav/block.json: the editor only shows a field for declared
 * attributes (WordPress drops undeclared ones on save), so until then the
 * extra level has no field and uses the "Select…" fallback.
 */
const CRD_MAX_DEPTH = 5;

/**
 * Register both blocks from their block.json files.
 * The nav variant must be registered second: its block.json references
 * the script/style handles created by the main block's registration.
 */
function crd_register_block() {
	register_block_type(
		__DIR__ . '/block.json',
		array(
			'render_callback' => 'crd_render_block',
		)
	);
	register_block_type(
		__DIR__ . '/nav/block.json',
		array(
			'render_callback' => 'crd_render_block',
		)
	);
}

/**
 * Hand the depth cap and the translated fallback placeholders to the shared
 * editor script, so the editor and the front end use one list. Hooked to
 * enqueue_block_editor_assets so this only runs on editor screens, not on
 * every request.
 */
function crd_editor_inline_settings() {
	wp_add_inline_script(
		generate_block_asset_handle( 'crd/cascading-redirect', 'editorScript' ),
		'window.crdCascade = ' . wp_json_encode( crd_editor_settings() ) . ';',
		'before'
	);
}
add_action( 'enqueue_block_editor_assets', 'crd_editor_inline_settings' );

/**
 * Settings the editor script reads from window.crdCascade.
 *
 * @return array
 */
function crd_editor_settings() {
	return array(
		'maxDepth'  => CRD_MAX_DEPTH,
		'fallbacks' => array(
			'main' => crd_fallback_placeholders( false ),
			'nav'  => crd_fallback_placeholders( true ),
		),
	);
}
add_action( 'init', 'crd_register_block' );

/**
 * Deepest level present in a menu tree (1 = flat list).
 */
function crd_tree_depth( $items, $level = 1 ) {
	$max = $level;
	foreach ( (array) $items as $item ) {
		if ( ! empty( $item['children'] ) && is_array( $item['children'] ) ) {
			$depth = crd_tree_depth( $item['children'], $level + 1 );
			if ( $depth > $max ) {
				$max = $depth;
			}
		}
	}
	return $max;
}

/**
 * Recursively sanitize a menu tree. Runs every 'url' value through
 * esc_url_raw() and drops any item whose URL sanitizes to empty (e.g.
 * javascript: URIs). Intermediate nodes (children only, no url) are kept.
 * Called after crd_menu_data so add-on saved-menu data is also covered.
 *
 * @param array $items Raw decoded menu items.
 * @return array
 */
function crd_sanitize_tree( $items ) {
	if ( ! is_array( $items ) ) {
		return array();
	}
	$out = array();
	foreach ( $items as $item ) {
		if ( ! is_array( $item ) ) {
			continue;
		}
		if ( array_key_exists( 'url', $item ) ) {
			$clean = esc_url_raw( (string) $item['url'] );
			if ( '' === $clean ) {
				continue;
			}
			$item['url'] = $clean;
		}
		if ( ! empty( $item['children'] ) ) {
			$item['children'] = crd_sanitize_tree( $item['children'] );
		}
		$out[] = $item;
	}
	return $out;
}

/**
 * Validate a user-supplied CSS color. Accepts hex (#rgb, #rgba, #rrggbb,
 * #rrggbbaa), a named color (e.g. "white"), a color function such as rgb(),
 * hsl() or oklch() with plain numeric arguments, and a custom property
 * reference such as var(--wp--preset--color--accent) from a theme palette.
 * Anything else returns '' so nothing can break out of the inline style.
 * Keep in sync with COLOR_RE in editor.js.
 *
 * @param mixed $color Raw attribute value.
 * @return string
 */
function crd_sanitize_color( $color ) {
	$color = trim( (string) $color );
	$patterns = array(
		'/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i',
		'/^[a-z]+$/i',
		'/^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[0-9a-z.,%\s\/+-]+\)$/i',
		'/^var\(\s*--[a-z0-9_-]+\s*\)$/i',
	);
	foreach ( $patterns as $pattern ) {
		if ( preg_match( $pattern, $color ) ) {
			return $color;
		}
	}
	return '';
}

/**
 * Wrapper classes and inline custom properties for the dropdown colors.
 * See the "Dropdown colors" section of style.css. Mirrored by colorProps()
 * in editor.js so the editor preview matches.
 *
 * @param array $attributes Block attributes.
 * @return array { class: string, style: string }
 */
function crd_color_attributes( $attributes ) {
	$mode = isset( $attributes['colorMode'] ) ? $attributes['colorMode'] : 'theme';
	if ( ! in_array( $mode, array( 'theme', 'light', 'dark', 'auto' ), true ) ) {
		$mode = 'theme';
	}

	// attribute => [ custom property, class flag, auto mode only ].
	$map = array(
		'selectTextColor'     => array( '--crd-custom-fg', 'crd-has-fg', false ),
		'selectBgColor'       => array( '--crd-custom-bg', 'crd-has-bg', false ),
		'selectTextColorDark' => array( '--crd-custom-fg-dark', '', true ),
		'selectBgColorDark'   => array( '--crd-custom-bg-dark', '', true ),
	);
	$classes = array( 'crd-scheme-' . $mode );
	$style   = '';
	foreach ( $map as $key => $entry ) {
		list( $var, $flag, $auto_only ) = $entry;
		if ( $auto_only && 'auto' !== $mode ) {
			continue;
		}
		$color = isset( $attributes[ $key ] ) ? crd_sanitize_color( $attributes[ $key ] ) : '';
		if ( '' === $color ) {
			continue;
		}
		$style .= $var . ':' . $color . ';';
		if ( $flag ) {
			$classes[] = $flag;
		}
	}

	return array(
		'class' => implode( ' ', $classes ),
		'style' => $style,
	);
}

/**
 * Text each level shows when its placeholder is missing or empty: a named
 * default per block for levels 1–3, then "Select…" up to CRD_MAX_DEPTH. The
 * placeholder attributes have no block.json defaults (WordPress doesn't
 * translate those), so these translated strings are what visitors see until
 * the user sets their own. The editor receives this same list through
 * crd_editor_settings().
 *
 * @param bool $is_nav Whether this is the Menu Item (nav) block.
 * @return string[] One string per level, CRD_MAX_DEPTH in all.
 */
function crd_fallback_placeholders( $is_nav ) {
	$named = $is_nav
		? array(
			__( 'Go to…', 'elmspur-cascade' ),
			__( 'Then…', 'elmspur-cascade' ),
			__( 'Finally…', 'elmspur-cascade' ),
		)
		: array(
			__( 'Select a category…', 'elmspur-cascade' ),
			__( 'Select an option…', 'elmspur-cascade' ),
			__( 'Select a destination…', 'elmspur-cascade' ),
		);
	return array_pad( array_slice( $named, 0, CRD_MAX_DEPTH ), CRD_MAX_DEPTH, __( 'Select…', 'elmspur-cascade' ) );
}

/**
 * Trims a placeholder the way JavaScript's String.prototype.trim() does, so a
 * value made only of Unicode whitespace (NBSP, U+3000, …) counts as empty on
 * the front end exactly as it does in the editor preview. PHP's trim() only
 * strips ASCII whitespace.
 *
 * @param string $value Raw placeholder text.
 * @return string
 */
function crd_trim_placeholder( $value ) {
	// Exactly the characters String.prototype.trim() removes, spelled out so
	// the result doesn't depend on the PCRE build's Unicode version.
	$ws      = '\x{0009}-\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}';
	$trimmed = preg_replace( '/^[' . $ws . ']+|[' . $ws . ']+$/u', '', $value );
	// preg_replace() returns null on invalid UTF-8; fall back to an ASCII trim.
	return null === $trimmed ? trim( $value ) : $trimmed;
}

/**
 * Server-side render. Outputs one <select> per level actually used by the
 * menu (capped), and embeds the hierarchy as a JSON data attribute that
 * view.js reads on the front end.
 *
 * Extensibility:
 *   crd_menu_data — filter the raw JSON before rendering (the companion
 *                   add-on uses this for saved/reusable menus via the
 *                   savedMenuId attribute).
 *
 * @param array    $attributes Block attributes.
 * @param string   $content    Block inner content (unused; dynamic block).
 * @param WP_Block $block      Block instance, used to detect the nav variant.
 * @return string
 */
function crd_render_block( $attributes, $content = '', $block = null ) {
	$is_nav = $block instanceof WP_Block && 'crd/cascading-redirect-nav' === $block->name;
	$raw = isset( $attributes['menuData'] ) ? $attributes['menuData'] : '[]';
	$raw = apply_filters( 'crd_menu_data', $raw, $attributes );

	$data = json_decode( $raw, true );
	if ( ! is_array( $data ) ) {
		$data = array();
	}
	$data = crd_sanitize_tree( $data );

	// Render as many dropdowns as the menu actually uses, up to the cap.
	$levels = max( 1, min( crd_tree_depth( $data ), CRD_MAX_DEPTH ) );

	$fallback_placeholders = crd_fallback_placeholders( $is_nav );
	$placeholders          = array();
	for ( $i = 0; $i < $levels; $i++ ) {
		$key   = 'placeholder' . ( $i + 1 );
		$value = isset( $attributes[ $key ] ) ? crd_trim_placeholder( (string) $attributes[ $key ] ) : '';
		$placeholders[] = '' !== $value ? $value : $fallback_placeholders[ $i ];
	}

	$auto_redirect = ! empty( $attributes['autoRedirect'] );
	$new_tab       = ! empty( $attributes['newTab'] );
	$button_label  = isset( $attributes['buttonLabel'] ) && '' !== $attributes['buttonLabel']
		? $attributes['buttonLabel']
		: __( 'Go', 'elmspur-cascade' );

	$colors = crd_color_attributes( $attributes );
	$extra  = array(
		'class' => 'crd-cascade' . ( $is_nav ? ' crd-cascade--nav' : '' ) . ' ' . $colors['class'],
	);
	if ( '' !== $colors['style'] ) {
		$extra['style'] = $colors['style'];
	}
	$wrapper_attributes = get_block_wrapper_attributes( $extra );

	ob_start();
	?>
	<div <?php echo $wrapper_attributes; // phpcs:ignore WordPress.Security.EscapeOutput ?>
		data-menu="<?php echo esc_attr( wp_json_encode( $data ) ); ?>"
		data-auto="<?php echo $auto_redirect ? '1' : '0'; ?>"
		data-newtab="<?php echo $new_tab ? '1' : '0'; ?>">

		<?php foreach ( $placeholders as $level => $placeholder ) : ?>
			<select
				class="crd-level"
				data-level="<?php echo (int) $level; ?>"
				aria-label="<?php echo esc_attr( $placeholder ); ?>"
				<?php disabled( 0 !== $level ); ?>>
				<option value=""><?php echo esc_html( $placeholder ); ?></option>
			</select>
		<?php endforeach; ?>

			<?php
			// In auto-redirect mode the button is hidden (crd-go--auto); view.js
			// un-hides it as a click-to-go fallback on Safari/iOS, where an
			// automatic redirect from a <select> change is blocked.
			$go_classes = 'crd-go wp-element-button' . ( $auto_redirect ? ' crd-go--auto' : '' );
			?>
			<button type="button" class="<?php echo esc_attr( $go_classes ); ?>" disabled>
				<?php echo esc_html( $button_label ); ?>
			</button>
	</div>
	<?php
	return ob_get_clean();
}
