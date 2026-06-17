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
	var InspectorControls = wp.blockEditor.InspectorControls;
	var useBlockProps = wp.blockEditor.useBlockProps;
	var PanelBody = wp.components.PanelBody;
	var TextareaControl = wp.components.TextareaControl;
	var TextControl = wp.components.TextControl;
	var ToggleControl = wp.components.ToggleControl;
	var Notice = wp.components.Notice;
	var Button = wp.components.Button;
	var Modal = wp.components.Modal;
	var el = wp.element.createElement;
	var Fragment = wp.element.Fragment;
	var useState = wp.element.useState;
	var __ = wp.i18n.__;

	// Cascade levels supported by the visual builder.
	var MAX_DEPTH = 5;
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
	 * Shared edit component. Detects which block it is rendering via
	 * props.name and adjusts the preview class for the nav variant.
	 */
	function Edit( props ) {
		var attrs = props.attributes;
		var setAttributes = props.setAttributes;
		var isNav = props.name === NAV_BLOCK;
		var blockProps = useBlockProps( {
			className: 'crd-cascade crd-cascade--editor' + ( isNav ? ' crd-cascade--nav' : '' ),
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
				{ title: __( 'Placeholders', 'elmspur-cascade' ), initialOpen: false },
				el( TextControl, {
					label: __( 'Level 1 placeholder', 'elmspur-cascade' ),
					value: attrs.placeholder1,
					onChange: function ( v ) {
						setAttributes( { placeholder1: v } );
					},
				} ),
				el( TextControl, {
					label: __( 'Level 2 placeholder', 'elmspur-cascade' ),
					value: attrs.placeholder2,
					onChange: function ( v ) {
						setAttributes( { placeholder2: v } );
					},
				} ),
				el( TextControl, {
					label: __( 'Level 3 placeholder', 'elmspur-cascade' ),
					value: attrs.placeholder3,
					onChange: function ( v ) {
						setAttributes( { placeholder3: v } );
					},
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

		var namedPlaceholders = [ attrs.placeholder1, attrs.placeholder2, attrs.placeholder3 ];
		var levels = Math.max( 1, Math.min( treeDepth( menu || [] ), MAX_DEPTH ) );
		var previewSelects = [];
		for ( var lv = 0; lv < levels; lv++ ) {
			previewSelects.push(
				previewSelect(
					namedPlaceholders[ lv ] || __( 'Select…', 'elmspur-cascade' ),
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
