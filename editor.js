/**
 * Cascading Redirect Dropdowns — editor side (v1.2).
 *
 * Registers two blocks from one shared codebase:
 *   crd/cascading-redirect      — the standalone block (anywhere)
 *   crd/cascading-redirect-nav  — compact variant that lives inside
 *                                 the core/navigation block (declared
 *                                 via "parent" in nav/block.json)
 *
 * Both share the same attributes, sidebar controls, tree builder, and
 * front-end script. Written with wp.element.createElement (no JSX) so
 * the plugin needs no npm build step.
 */
( function ( wp ) {
	'use strict';

	var registerBlockType = wp.blocks.registerBlockType;
	var getBlockType = wp.blocks.getBlockType;
	var InspectorControls = wp.blockEditor.InspectorControls;
	var useBlockProps = wp.blockEditor.useBlockProps;
	var PanelColorSettings = wp.blockEditor.PanelColorSettings;
	var PanelBody = wp.components.PanelBody;
	var TextareaControl = wp.components.TextareaControl;
	var TextControl = wp.components.TextControl;
	var ToggleControl = wp.components.ToggleControl;
	var SelectControl = wp.components.SelectControl;
	var Notice = wp.components.Notice;
	var Button = wp.components.Button;
	var Modal = wp.components.Modal;
	var el = wp.element.createElement;
	var Fragment = wp.element.Fragment;
	var useState = wp.element.useState;
	var __ = wp.i18n.__;
	var sprintf = wp.i18n.sprintf;

	// Set by crd_editor_settings() in elmspur-cascade.php: the depth cap and
	// the translated fallback placeholders, so the editor and the front end
	// share one source. The defaults only matter if that script is missing.
	var SETTINGS = window.crdCascade || {};
	var MAX_DEPTH = SETTINGS.maxDepth || 5;
	var FALLBACKS = SETTINGS.fallbacks || {};
	var NAV_BLOCK = 'crd/cascading-redirect-nav';

	function treeDepth( items, level ) {
		level = level || 1;
		var max = level;
		( items || [] ).forEach( function ( item ) {
			if ( Array.isArray( item.children ) && item.children.length ) {
				var d = treeDepth( item.children, level + 1 );
				if ( d > max ) {
					max = d;
				}
			}
		} );
		return max;
	}

	function parseMenu( raw ) {
		try {
			var parsed = JSON.parse( raw );
			return Array.isArray( parsed ) ? parsed : null;
		} catch ( e ) {
			return null;
		}
	}

	var COLOR_MODES = [ 'theme', 'light', 'dark', 'auto' ];
	// Keep in sync with crd_sanitize_color() in elmspur-cascade.php.
	var COLOR_RE = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]+|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[0-9a-z.,%\s\/+-]+\)|var\(\s*--[a-z0-9_-]+\s*\))$/i;

	// Scheme defaults, matching style.css.
	var LIGHT_PAIR = { fg: '#1e1e1e', bg: '#ffffff' };
	var DARK_PAIR = { fg: '#f0f0f0', bg: '#2b2b2e' };

	/**
	 * Relative luminance (0–1) of any CSS color the browser can resolve,
	 * or null if it can't be resolved to sRGB (e.g. an undefined var()).
	 */
	function luminance( color ) {
		var probe = document.createElement( 'span' );
		probe.style.color = color;
		if ( ! probe.style.color ) {
			return null;
		}
		document.body.appendChild( probe );
		var m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec( getComputedStyle( probe ).color );
		probe.remove();
		if ( ! m ) {
			return null;
		}
		var c = [ m[ 1 ], m[ 2 ], m[ 3 ] ].map( function ( v ) {
			v = v / 255;
			return v <= 0.03928 ? v / 12.92 : Math.pow( ( v + 0.055 ) / 1.055, 2.4 );
		} );
		return 0.2126 * c[ 0 ] + 0.7152 * c[ 1 ] + 0.0722 * c[ 2 ];
	}

	/**
	 * A readable partner for a custom color, so a text color is never left
	 * on the theme's/scheme's background (or vice versa) — e.g. white text
	 * on a dark theme's white select background. `side` is the side the user
	 * picked ('fg' or 'bg'); the opposite side of the contrasting pair is
	 * returned. Unresolvable colors fall back to the given default pair.
	 */
	function contrastPartner( color, side, fallbackPair ) {
		var lum = luminance( color );
		var other = 'fg' === side ? 'bg' : 'fg';
		if ( null === lum ) {
			return fallbackPair[ other ];
		}
		// A light text color needs a dark background, and vice versa; a light
		// background needs dark text.
		var isLight = lum > 0.4;
		if ( 'fg' === side ) {
			return isLight ? DARK_PAIR.bg : LIGHT_PAIR.bg;
		}
		return isLight ? LIGHT_PAIR.fg : DARK_PAIR.fg;
	}

	/**
	 * Wrapper class + inline custom properties for the dropdown colors.
	 * Mirrors crd_color_attributes() in PHP so the preview matches.
	 */
	function colorProps( attrs ) {
		var mode = COLOR_MODES.indexOf( attrs.colorMode ) !== -1 ? attrs.colorMode : 'theme';
		var classes = [ 'crd-scheme-' + mode ];
		var style = {};
		function add( varName, value, flag ) {
			if ( value && COLOR_RE.test( value ) ) {
				style[ varName ] = value;
				if ( flag ) {
					classes.push( flag );
				}
			}
		}
		add( '--crd-custom-fg', attrs.selectTextColor, 'crd-has-fg' );
		add( '--crd-custom-bg', attrs.selectBgColor, 'crd-has-bg' );
		if ( 'auto' === mode ) {
			add( '--crd-custom-fg-dark', attrs.selectTextColorDark );
			add( '--crd-custom-bg-dark', attrs.selectBgColorDark );
		}
		return { className: classes.join( ' ' ), style: style };
	}

	function clone( tree ) {
		return JSON.parse( JSON.stringify( tree ) );
	}

	/**
	 * Visual tree builder. `path` arrays address a node by its index at
	 * each level, e.g. [1,0,2] = 2nd top item -> 1st child -> 3rd child.
	 */
	function TreeBuilder( props ) {
		var tree = props.tree;
		var onChange = props.onChange;

		function commit( next ) {
			onChange( JSON.stringify( next, null, 2 ) );
		}

		function listAt( t, path ) {
			var list = t;
			for ( var i = 0; i < path.length - 1; i++ ) {
				list = list[ path[ i ] ].children;
			}
			return list;
		}

		function nodeAtPath( t, path ) {
			return listAt( t, path )[ path[ path.length - 1 ] ];
		}

		function setField( path, field, value ) {
			var next = clone( tree );
			nodeAtPath( next, path )[ field ] = value;
			commit( next );
		}

		function addItem( parentPath ) {
			var next = clone( tree );
			var list;
			if ( parentPath.length === 0 ) {
				list = next;
			} else {
				var parent = nodeAtPath( next, parentPath );
				if ( ! Array.isArray( parent.children ) ) {
					parent.children = [];
				}
				delete parent.url; // items with sub-items don't redirect
				list = parent.children;
			}
			list.push( { label: '', url: '' } );
			commit( next );
		}

		function removeNode( path ) {
			var next = clone( tree );
			listAt( next, path ).splice( path[ path.length - 1 ], 1 );
			( function prune( list ) {
				list.forEach( function ( n ) {
					if ( Array.isArray( n.children ) ) {
						if ( n.children.length === 0 ) {
							delete n.children;
						} else {
							prune( n.children );
						}
					}
				} );
			} )( next );
			commit( next );
		}

		function moveNode( path, dir ) {
			var next = clone( tree );
			var list = listAt( next, path );
			var i = path[ path.length - 1 ];
			var j = i + dir;
			if ( j < 0 || j >= list.length ) {
				return;
			}
			var tmp = list[ i ];
			list[ i ] = list[ j ];
			list[ j ] = tmp;
			commit( next );
		}

		function renderNode( node, path, depth ) {
			var hasChildren = Array.isArray( node.children ) && node.children.length > 0;

			var row = el(
				'div',
				{ className: 'crd-node-row' },
				el( TextControl, {
					className: 'crd-field',
					label: __( 'Label', 'elmspur-cascade' ),
					hideLabelFromVision: true,
					placeholder: __( 'Label (what the visitor sees)', 'elmspur-cascade' ),
					value: node.label || '',
					onChange: function ( v ) {
						setField( path, 'label', v );
					},
				} ),
				hasChildren
					? el( 'span', { className: 'crd-haskids' }, __( 'has sub-items ▸', 'elmspur-cascade' ) )
					: el( TextControl, {
						className: 'crd-field',
						label: __( 'URL', 'elmspur-cascade' ),
						hideLabelFromVision: true,
						type: 'url',
						placeholder: 'https:// destination URL',
						value: node.url || '',
						onChange: function ( v ) {
							setField( path, 'url', v );
						},
					} ),
				el(
					'div',
					{ className: 'crd-node-actions' },
					el( Button, {
						size: 'small',
						label: __( 'Move up', 'elmspur-cascade' ),
						showTooltip: true,
						onClick: function () {
							moveNode( path, -1 );
						},
					}, '↑' ),
					el( Button, {
						size: 'small',
						label: __( 'Move down', 'elmspur-cascade' ),
						showTooltip: true,
						onClick: function () {
							moveNode( path, 1 );
						},
					}, '↓' ),
					depth < MAX_DEPTH - 1
						? el( Button, {
							size: 'small',
							variant: 'secondary',
							onClick: function () {
								addItem( path );
							},
						}, __( '+ Sub', 'elmspur-cascade' ) )
						: null,
					el( Button, {
						size: 'small',
						isDestructive: true,
						label: __( 'Delete item (and its sub-items)', 'elmspur-cascade' ),
						showTooltip: true,
						onClick: function () {
							removeNode( path );
						},
					}, '✕' )
				)
			);

			return el(
				'div',
				{ className: 'crd-node', key: path.join( '-' ) },
				row,
				hasChildren
					? el( 'div', { className: 'crd-node-children' }, renderList( node.children, path, depth + 1 ) )
					: null
			);
		}

		function renderList( items, parentPath, depth ) {
			return el(
				Fragment,
				{},
				items.map( function ( node, i ) {
					return renderNode( node, parentPath.concat( i ), depth );
				} ),
				el( Button, {
					className: 'crd-add',
					variant: 'secondary',
					size: 'small',
					onClick: function () {
						addItem( parentPath );
					},
				}, depth === 0 ? __( '+ Add top-level item', 'elmspur-cascade' ) : __( '+ Add item', 'elmspur-cascade' ) )
			);
		}

		return el(
			'div',
			{ className: 'crd-builder' },
			el( 'p', { className: 'crd-builder-help' },
				__( 'Items with a URL are destinations. Click "+ Sub" to give an item sub-items instead (up to ', 'elmspur-cascade' ) + MAX_DEPTH + __( ' levels). Deleting an item also deletes everything under it.', 'elmspur-cascade' )
			),
			renderList( tree, [], 0 )
		);
	}

	/**
	 * Text each level shows when its placeholder field is empty, from
	 * crd_fallback_placeholders() in PHP: one string per level.
	 */
	function fallbackPlaceholdersFor( isNav ) {
		var list = FALLBACKS[ isNav ? 'nav' : 'main' ] || [];
		var out = [];
		for ( var i = 0; i < MAX_DEPTH; i++ ) {
			out.push( list[ i ] || __( 'Select…', 'elmspur-cascade' ) );
		}
		return out;
	}

	/**
	 * How many levels (1, 2, …) have a placeholderN attribute declared in
	 * the block's block.json, up to MAX_DEPTH. Only those get a sidebar
	 * field: WordPress drops undeclared attributes on save, so a field for
	 * one would silently lose what the user types.
	 */
	function declaredPlaceholderLevels( blockName ) {
		var type = getBlockType( blockName );
		var attributes = ( type && type.attributes ) || {};
		var n = 0;
		while ( n < MAX_DEPTH && attributes[ 'placeholder' + ( n + 1 ) ] ) {
			n++;
		}
		return n;
	}

	/**
	 * A placeholder's text, or '' if it is empty or only whitespace.
	 * String.prototype.trim() strips Unicode whitespace (NBSP, U+3000, …);
	 * crd_trim_placeholder() in PHP strips the same set.
	 */
	function cleanPlaceholder( value ) {
		return ( value || '' ).trim();
	}

	/**
	 * Shared edit component. Detects which block it is rendering via
	 * props.name and adjusts the preview class for the nav variant.
	 */
	function Edit( props ) {
		var attrs = props.attributes;
		var setAttributes = props.setAttributes;
		var isNav = props.name === NAV_BLOCK;
		var fallbackPlaceholders = fallbackPlaceholdersFor( isNav );
		var colors = colorProps( attrs );
		var blockProps = useBlockProps( {
			className: 'crd-cascade crd-cascade--editor' + ( isNav ? ' crd-cascade--nav' : '' ) + ' ' + colors.className,
			style: colors.style,
		} );
		var menu = parseMenu( attrs.menuData );
		var invalid = menu === null;
		var builderState = useState( false );
		var builderOpen = builderState[ 0 ];
		var setBuilderOpen = builderState[ 1 ];

		function onMenuChange( v ) {
			setAttributes( { menuData: v } );
		}

		var modal = builderOpen
			? el(
				Modal,
				{
					title: __( 'Menu tree builder', 'elmspur-cascade' ),
					className: 'crd-modal',
					onRequestClose: function () {
						setBuilderOpen( false );
					},
					shouldCloseOnClickOutside: false,
				},
				invalid
					? el(
						Notice,
						{ status: 'error', isDismissible: false },
						__( 'The stored menu data is not valid JSON, so the builder cannot load it. Fix or clear it in the "Advanced (JSON)" panel first.', 'elmspur-cascade' )
					)
					: el( TreeBuilder, { tree: menu, onChange: onMenuChange } ),
				el(
					'div',
					{ className: 'crd-modal-footer' },
					el( Button, {
						variant: 'primary',
						onClick: function () {
							setBuilderOpen( false );
						},
					}, __( 'Done', 'elmspur-cascade' ) )
				)
			)
			: null;

		// Text and background are set as a pair: picking one when the other is
		// empty fills the other with a contrasting color, and clearing either
		// clears both, so a lone custom color can't end up unreadable against
		// the theme's or scheme's other color.
		var defaultPair = 'dark' === attrs.colorMode ? DARK_PAIR : LIGHT_PAIR;
		function colorSetting( label, key, side, partnerKey, fallbackPair ) {
			return {
				label: label,
				value: attrs[ key ] || undefined,
				onChange: function ( v ) {
					var next = {};
					next[ key ] = v || '';
					if ( ! v ) {
						next[ partnerKey ] = '';
					} else if ( ! attrs[ partnerKey ] ) {
						next[ partnerKey ] = contrastPartner( v, side, fallbackPair );
					}
					setAttributes( next );
				},
			};
		}

		var sidebar = el(
			InspectorControls,
			{},
			el(
				PanelBody,
				{ title: __( 'Menu', 'elmspur-cascade' ), initialOpen: true },
				invalid
					? el(
						Notice,
						{ status: 'error', isDismissible: false },
						__( 'The menu data is not valid JSON. The front end will show empty dropdowns until it is fixed.', 'elmspur-cascade' )
					)
					: null,
				el( Button, {
					variant: 'primary',
					onClick: function () {
						setBuilderOpen( true );
					},
				}, __( 'Open menu builder', 'elmspur-cascade' ) )
			),
			el(
				PanelBody,
				{ title: __( 'Behavior', 'elmspur-cascade' ), initialOpen: false },
				el( ToggleControl, {
					label: __( 'Redirect immediately on final selection', 'elmspur-cascade' ),
					help: __( 'When off, a button is shown and the visitor clicks it to go.', 'elmspur-cascade' ),
					checked: !! attrs.autoRedirect,
					onChange: function ( v ) {
						setAttributes( { autoRedirect: v } );
					},
				} ),
				el( ToggleControl, {
					label: __( 'Open in a new tab', 'elmspur-cascade' ),
					checked: !! attrs.newTab,
					onChange: function ( v ) {
						setAttributes( { newTab: v } );
					},
				} ),
				! attrs.autoRedirect
					? el( TextControl, {
						label: __( 'Button label', 'elmspur-cascade' ),
						value: attrs.buttonLabel,
						onChange: function ( v ) {
							setAttributes( { buttonLabel: v } );
						},
					} )
					: null
			),
			el(
				PanelBody,
				{ title: __( 'Dropdown colors', 'elmspur-cascade' ), initialOpen: false },
				el( SelectControl, {
					label: __( 'Color mode', 'elmspur-cascade' ),
					value: attrs.colorMode || 'theme',
					options: [
						{ value: 'theme', label: __( 'Theme default', 'elmspur-cascade' ) },
						{ value: 'light', label: __( 'Light', 'elmspur-cascade' ) },
						{ value: 'dark', label: __( 'Dark', 'elmspur-cascade' ) },
						{ value: 'auto', label: __( "Auto (follow visitor's light/dark setting)", 'elmspur-cascade' ) },
					],
					help: __( 'Use Dark on dark themes if dropdown text is hard to read. "Theme default" leaves styling to your theme.', 'elmspur-cascade' ),
					onChange: function ( v ) {
						setAttributes( { colorMode: v } );
					},
				} )
			),
			el( PanelColorSettings, {
				title: __( 'Custom dropdown colors', 'elmspur-cascade' ),
				initialOpen: false,
				colorSettings: [
					colorSetting(
						'auto' === attrs.colorMode ? __( 'Text (light mode)', 'elmspur-cascade' ) : __( 'Text', 'elmspur-cascade' ),
						'selectTextColor', 'fg', 'selectBgColor', defaultPair
					),
					colorSetting(
						'auto' === attrs.colorMode ? __( 'Background (light mode)', 'elmspur-cascade' ) : __( 'Background', 'elmspur-cascade' ),
						'selectBgColor', 'bg', 'selectTextColor', defaultPair
					),
				].concat( 'auto' === attrs.colorMode ? [
					colorSetting( __( 'Text (dark mode)', 'elmspur-cascade' ), 'selectTextColorDark', 'fg', 'selectBgColorDark', DARK_PAIR ),
					colorSetting( __( 'Background (dark mode)', 'elmspur-cascade' ), 'selectBgColorDark', 'bg', 'selectTextColorDark', DARK_PAIR ),
				] : [] ),
			} ),
			el(
				PanelBody,
				{ title: __( 'Placeholders', 'elmspur-cascade' ), initialOpen: false },
				// One field per level with a declared placeholder attribute.
				// The grey hint is the text that level shows when left empty.
				fallbackPlaceholders.slice( 0, declaredPlaceholderLevels( props.name ) ).map( function ( hint, i ) {
					var n = i + 1;
					var key = 'placeholder' + n;
					return el( TextControl, {
						key: key,
						/* translators: %d: dropdown level number. */
						label: sprintf( __( 'Level %d placeholder', 'elmspur-cascade' ), n ),
						value: attrs[ key ] || '',
						placeholder: hint,
						onChange: function ( v ) {
							var update = {};
							update[ key ] = v;
							setAttributes( update );
						},
					} );
				} )
			),
			el(
				PanelBody,
				{ title: __( 'Advanced (JSON)', 'elmspur-cascade' ), initialOpen: false },
				el( TextareaControl, {
					label: __( 'Hierarchy (JSON)', 'elmspur-cascade' ),
					help: __( 'The same data the builder edits. Each item has a "label", and either "children" or a "url".', 'elmspur-cascade' ),
					rows: 14,
					value: attrs.menuData,
					onChange: onMenuChange,
				} )
			)
		);

		function previewSelect( placeholder, items, disabled, key ) {
			var options = [ el( 'option', { key: 'ph' }, placeholder ) ];
			( items || [] ).forEach( function ( item, i ) {
				options.push( el( 'option', { key: 'o' + i }, item.label || '' ) );
			} );
			return el(
				'select',
				{
					key: key,
					className: 'crd-level',
					disabled: disabled,
					onMouseDown: function ( e ) {
						e.preventDefault();
					},
				},
				options
			);
		}

		var levels = Math.max( 1, Math.min( treeDepth( menu || [] ), MAX_DEPTH ) );
		var previewSelects = [];
		for ( var lv = 0; lv < levels; lv++ ) {
			previewSelects.push(
				previewSelect(
					cleanPlaceholder( attrs[ 'placeholder' + ( lv + 1 ) ] ) || fallbackPlaceholders[ lv ],
					0 === lv ? ( menu || [] ) : [],
					0 !== lv,
					'lv' + lv
				)
			);
		}

		var preview = el(
			'div',
			blockProps,
			previewSelects,
			! attrs.autoRedirect
				? el( 'button', { type: 'button', className: 'crd-go wp-element-button', disabled: true }, attrs.buttonLabel || __( 'Go', 'elmspur-cascade' ) )
				: null,
			props.isSelected
				? el( Button, {
					className: 'crd-canvas-edit',
					variant: 'secondary',
					size: 'small',
					onClick: function () {
						setBuilderOpen( true );
					},
				}, __( 'Edit menu tree', 'elmspur-cascade' ) )
				: null
		);

		return el( Fragment, {}, sidebar, modal, preview );
	}

	// Dynamic blocks — markup comes from PHP's render_callback.
	function save() {
		return null;
	}

	registerBlockType( 'crd/cascading-redirect', { edit: Edit, save: save } );
	registerBlockType( NAV_BLOCK, { edit: Edit, save: save } );
} )( window.wp );
